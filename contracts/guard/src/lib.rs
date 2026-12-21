#![no_std]
//! RWA Guard: the admin of a Blend v2 pool whose collateral is a regulated
//! Stellar asset (auth-required, revocable, clawback-enabled).
//!
//! Blend assumes collateral can always move and is always where its books say
//! it is. An issuer's powers break both assumptions. The guard closes that gap:
//!
//! * `sync` (anyone can call it) reads the asset's real on-chain state and
//!   moves the pool's status:
//!   * pool de-authorized by the issuer (frozen) or collateral clawed back
//!     (shortfall): **admin frozen (4)**, which stops borrowing and new supply;
//!   * NAV stale, or risk score at or above the limit: **admin on ice (2)**,
//!     which stops borrowing;
//!   * all clear again, and the guard set the status: back to **active (0)**.
//! * `start_liquidation` / `fill_liquidation` are the liquidation route. They
//!   refuse while the asset is frozen and only fill for liquidators the issuer
//!   has authorized, then withdraw the seized collateral to them in the same
//!   transaction. Blend's own permissionless auction fill still exists; the
//!   issuer's authorization is what stops seized collateral leaving the pool
//!   for anyone else.
//! * `risk` gives a 0–100 score from issuer powers, NAV age, exit liquidity,
//!   freeze state and any shortfall.
//!
//! The issuer's account flags live on the classic account, which contracts
//! cannot read, so the keeper attests them from Horizon with `attest_issuer`.

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, token, vec, Address, Env, Symbol,
};

mod blend {
    soroban_sdk::contractimport!(file = "../../wasm/blend_pool.wasm");
}
pub use blend::{Client as PoolClient, Request};

pub const SCALAR_12: i128 = 1_000_000_000_000;
pub const STATUS_ADMIN_ACTIVE: u32 = 0;
pub const STATUS_ADMIN_ON_ICE: u32 = 2;
pub const STATUS_ADMIN_FROZEN: u32 = 4;
/// Above the highest score a fresh NAV can give (80), so only a stale NAV
/// or a frozen/short asset ever stops borrowing.
pub const RISK_ON_ICE: u32 = 90;

// ---------- the SEP-40 feed (nav_oracle) ----------

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "OracleClient")]
pub trait Oracle {
    fn lastprice(e: Env, asset: Asset) -> Option<PriceData>;
}

// ---------- guard types ----------

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub pool: Address,
    /// Stellar Asset Contract of the regulated collateral.
    pub rwa: Address,
    /// Asset liquidators repay with (USDC).
    pub debt_asset: Address,
    pub oracle: Address,
    /// Oldest NAV the guard accepts, in seconds.
    pub max_nav_age: u64,
    /// Collateral shortfall (underlying units) ignored as rounding.
    pub shortfall_tolerance: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IssuerFlags {
    pub auth_required: bool,
    pub auth_revocable: bool,
    pub clawback_enabled: bool,
    /// Ledger time the keeper attested these flags.
    pub attested_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RiskReport {
    pub score: u32,
    pub frozen: bool,
    pub shortfall: i128,
    pub nav: i128,
    pub nav_age: u64,
    pub nav_stale: bool,
    pub liquidity_score: u32,
    pub flags: IssuerFlags,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SyncReport {
    pub risk: RiskReport,
    pub status_before: u32,
    pub status_after: u32,
}

#[contracttype]
enum Key {
    Admin,
    Config,
    Flags,
    Liquidity,
    /// Status the guard itself set (so it only lifts its own restrictions).
    GuardStatus,
}

// ---------- events ----------

/// The guard moved the pool's Blend status.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StatusChanged {
    pub before: u32,
    pub after: u32,
    pub score: u32,
}

/// The keeper attested the issuer account's flags.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IssuerAttested {
    pub auth_required: bool,
    pub auth_revocable: bool,
    pub clawback_enabled: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LiquidationStarted {
    #[topic]
    pub user: Address,
    pub block: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LiquidationFilled {
    #[topic]
    pub liquidator: Address,
    #[topic]
    pub user: Address,
    pub seized: i128,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum GuardError {
    AssetFrozen = 1,
    NotAuthorizedByIssuer = 2,
    NavStale = 3,
    Shortfall = 4,
    BadInput = 5,
}

const TTL_LOW: u32 = 100_000;
const TTL_HIGH: u32 = 500_000;

#[contract]
pub struct Guard;

fn cfg(e: &Env) -> Config {
    e.storage().instance().extend_ttl(TTL_LOW, TTL_HIGH);
    e.storage().instance().get(&Key::Config).unwrap()
}

fn admin(e: &Env) -> Address {
    e.storage().instance().get(&Key::Admin).unwrap()
}

/// Underlying the pool should hold for the RWA reserve:
/// supplied - borrowed + backstop credit.
fn expected_balance(e: &Env, c: &Config) -> i128 {
    let r = PoolClient::new(e, &c.pool).get_reserve(&c.rwa);
    let supplied = r.data.b_supply * r.data.b_rate / SCALAR_12;
    let borrowed = r.data.d_supply * r.data.d_rate / SCALAR_12;
    supplied - borrowed + r.data.backstop_credit
}

fn compute_risk(e: &Env, c: &Config) -> RiskReport {
    let flags: IssuerFlags = e.storage().instance().get(&Key::Flags).unwrap_or(IssuerFlags {
        auth_required: true,
        auth_revocable: true,
        clawback_enabled: true,
        attested_at: 0,
    });
    let liquidity_score: u32 = e.storage().instance().get(&Key::Liquidity).unwrap_or(0);
    let frozen = !token::StellarAssetClient::new(e, &c.rwa).authorized(&c.pool);
    let actual = token::TokenClient::new(e, &c.rwa).balance(&c.pool);
    let gap = expected_balance(e, c) - actual;
    let shortfall = if gap > c.shortfall_tolerance { gap } else { 0 };

    let now = e.ledger().timestamp();
    let (nav, nav_age) = match OracleClient::new(e, &c.oracle).lastprice(&Asset::Stellar(c.rwa.clone())) {
        Some(p) => (p.price, now.saturating_sub(p.timestamp)),
        None => (0, u64::MAX),
    };
    let nav_stale = nav <= 0 || nav_age > c.max_nav_age;

    let score = if frozen || shortfall > 0 {
        100
    } else {
        let mut s: u64 = 0;
        if flags.clawback_enabled {
            s += 25;
        }
        if flags.auth_revocable {
            s += 15;
        }
        if flags.auth_required {
            s += 5;
        }
        if nav_stale {
            s += 40;
        } else if c.max_nav_age > 0 {
            s += nav_age * 15 / c.max_nav_age;
        }
        s += (100 - liquidity_score.min(100) as u64) / 5;
        s.min(100) as u32
    };
    RiskReport { score, frozen, shortfall, nav, nav_age, nav_stale, liquidity_score, flags }
}

#[contractimpl]
impl Guard {
    pub fn __constructor(e: Env, admin: Address, config: Config) {
        if config.max_nav_age == 0 || config.shortfall_tolerance < 0 {
            panic_with_error!(&e, GuardError::BadInput);
        }
        e.storage().instance().set(&Key::Admin, &admin);
        e.storage().instance().set(&Key::Config, &config);
        e.storage().instance().extend_ttl(TTL_LOW, TTL_HIGH);
    }

    /// Finish the hand-over after the current pool admin calls `propose_admin(guard)`.
    pub fn accept_pool_admin(e: Env) {
        admin(&e).require_auth();
        PoolClient::new(&e, &cfg(&e).pool).accept_admin();
    }

    /// Hand pool admin to a new address (e.g. an upgraded guard).
    /// The new admin must call `accept_admin` on the pool.
    pub fn propose_pool_admin(e: Env, new_admin: Address) {
        admin(&e).require_auth();
        PoolClient::new(&e, &cfg(&e).pool).propose_admin(&new_admin);
    }

    /// Keeper posts the issuer account's flags, read from Horizon.
    pub fn attest_issuer(e: Env, auth_required: bool, auth_revocable: bool, clawback_enabled: bool) {
        admin(&e).require_auth();
        let f = IssuerFlags {
            auth_required,
            auth_revocable,
            clawback_enabled,
            attested_at: e.ledger().timestamp(),
        };
        e.storage().instance().set(&Key::Flags, &f);
        IssuerAttested { auth_required, auth_revocable, clawback_enabled }.publish(&e);
    }

    /// 0-100 depth of exit liquidity for the RWA, set by the operator.
    pub fn set_liquidity_score(e: Env, score: u32) {
        admin(&e).require_auth();
        if score > 100 {
            panic_with_error!(&e, GuardError::BadInput);
        }
        e.storage().instance().set(&Key::Liquidity, &score);
    }

    pub fn risk(e: Env) -> RiskReport {
        compute_risk(&e, &cfg(&e))
    }

    /// Read the asset's real state and set the pool's status to match.
    pub fn sync(e: Env) -> SyncReport {
        let c = cfg(&e);
        let pool = PoolClient::new(&e, &c.pool);
        let risk = compute_risk(&e, &c);
        let before = pool.get_config().status;

        let want = if risk.frozen || risk.shortfall > 0 {
            Some(STATUS_ADMIN_FROZEN)
        } else if risk.nav_stale || risk.score >= RISK_ON_ICE {
            Some(STATUS_ADMIN_ON_ICE)
        } else {
            None
        };
        let guard_set: Option<u32> = e.storage().instance().get(&Key::GuardStatus);

        match want {
            Some(s) => {
                // Only tighten: never loosen a stricter status someone else set.
                if before < s || guard_set.is_some() && before != s {
                    pool.set_status(&s);
                }
                e.storage().instance().set(&Key::GuardStatus, &s);
            }
            None => {
                if guard_set.is_some() {
                    pool.set_status(&STATUS_ADMIN_ACTIVE);
                    e.storage().instance().remove(&Key::GuardStatus);
                }
            }
        }
        let after = pool.get_config().status;
        if after != before {
            StatusChanged { before, after, score: risk.score }.publish(&e);
        }
        SyncReport { risk, status_before: before, status_after: after }
    }

    /// Start a Blend liquidation auction for an unhealthy borrower.
    /// Blend itself checks that the position is unhealthy.
    pub fn start_liquidation(e: Env, user: Address, percent: u32) -> u32 {
        let c = cfg(&e);
        let risk = compute_risk(&e, &c);
        if risk.frozen {
            panic_with_error!(&e, GuardError::AssetFrozen);
        }
        if risk.shortfall > 0 {
            panic_with_error!(&e, GuardError::Shortfall);
        }
        if risk.nav_stale {
            panic_with_error!(&e, GuardError::NavStale);
        }
        let a = PoolClient::new(&e, &c.pool).new_auction(
            &0u32,
            &user,
            &vec![&e, c.debt_asset.clone()],
            &vec![&e, c.rwa.clone()],
            &percent,
        );
        LiquidationStarted { user, block: a.block }.publish(&e);
        a.block
    }

    /// Fill the auction for an issuer-authorized liquidator: take on the
    /// debt, repay it (up to `max_repay`) and withdraw the seized collateral
    /// to the liquidator, all in one Blend `submit`.
    pub fn fill_liquidation(e: Env, liquidator: Address, user: Address, max_repay: i128) -> i128 {
        liquidator.require_auth();
        let c = cfg(&e);
        if max_repay <= 0 {
            panic_with_error!(&e, GuardError::BadInput);
        }
        let sac = token::StellarAssetClient::new(&e, &c.rwa);
        // An account with no trustline makes authorized() trap (SAC error #13); that is
        // "not authorized by the issuer" too.
        if !matches!(sac.try_authorized(&liquidator), Ok(Ok(true))) {
            panic_with_error!(&e, GuardError::NotAuthorizedByIssuer);
        }
        let risk = compute_risk(&e, &c);
        if risk.frozen {
            panic_with_error!(&e, GuardError::AssetFrozen);
        }
        if risk.shortfall > 0 {
            panic_with_error!(&e, GuardError::Shortfall);
        }
        if risk.nav_stale {
            panic_with_error!(&e, GuardError::NavStale);
        }
        let rwa = token::TokenClient::new(&e, &c.rwa);
        let before = rwa.balance(&liquidator);
        PoolClient::new(&e, &c.pool).submit(
            &liquidator,
            &liquidator,
            &liquidator,
            &vec![
                &e,
                Request { request_type: 6, address: user.clone(), amount: 100 },
                Request { request_type: 5, address: c.debt_asset.clone(), amount: max_repay },
                Request { request_type: 3, address: c.rwa.clone(), amount: 1_000_000_000_000_000_000 },
            ],
        );
        let seized = rwa.balance(&liquidator) - before;
        LiquidationFilled { liquidator, user, seized }.publish(&e);
        seized
    }

    pub fn config(e: Env) -> Config {
        cfg(&e)
    }
}

#[cfg(test)]
mod test;
