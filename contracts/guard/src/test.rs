#![cfg(test)]
//! Runs against Blend's own v2 wasm (fetched from testnet, hashes in
//! wasm/SHA256SUMS) and real Stellar Asset Contracts with issuer flags.
use super::*;
use nav_oracle::{NavOracle, NavOracleClient, Source};
use soroban_sdk::{
    testutils::{Address as _, Ledger, LedgerInfo},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, String,
};

mod factory {
    soroban_sdk::contractimport!(file = "../../wasm/blend_pool_factory.wasm");
}
mod backstop {
    soroban_sdk::contractimport!(file = "../../wasm/blend_backstop.wasm");
}
mod emitter {
    soroban_sdk::contractimport!(file = "../../wasm/blend_emitter.wasm");
}
mod comet {
    soroban_sdk::contractimport!(file = "../../wasm/comet.wasm");
}

const S7: i128 = 10_000_000;
const DAY: u64 = 86_400;

struct Fx<'a> {
    e: Env,
    pool: PoolClient<'a>,
    guard: GuardClient<'a>,
    oracle: NavOracleClient<'a>,
    rwa: StellarAssetClient<'a>,
    rwa_t: TokenClient<'a>,
    usdc: StellarAssetClient<'a>,
    borrower: Address,
    liquidator: Address,
}

fn reserve_cfg(index: u32, c: u32, l: u32) -> blend::ReserveConfig {
    blend::ReserveConfig {
        index,
        decimals: 7,
        c_factor: c,
        l_factor: l,
        util: 8_000_000,
        max_util: 9_500_000,
        r_base: 100_000,
        r_one: 500_000,
        r_two: 5_000_000,
        r_three: 15_000_000,
        reactivity: 20,
        supply_cap: i128::MAX,
        enabled: true,
    }
}

fn setup<'a>() -> Fx<'a> {
    let e = Env::default();
    e.cost_estimate().budget().reset_unlimited();
    e.mock_all_auths_allowing_non_root_auth();
    e.ledger().set(LedgerInfo {
        timestamp: 1_797_800_000,
        protocol_version: 30,
        sequence_number: 1_000,
        network_id: [0; 32],
        base_reserve: 10,
        min_temp_entry_ttl: 10,
        min_persistent_entry_ttl: 1_000_000,
        max_entry_ttl: 3_110_400,
    });
    let op = Address::generate(&e);

    // Tokens: BLND, USDC and the regulated RWA (auth required + revocable + clawback).
    let blnd = e.register_stellar_asset_contract_v2(op.clone());
    let usdc = e.register_stellar_asset_contract_v2(op.clone());
    let rwa = e.register_stellar_asset_contract_v2(op.clone());
    rwa.issuer().set_flag(soroban_sdk::testutils::IssuerFlags::RequiredFlag);
    rwa.issuer().set_flag(soroban_sdk::testutils::IssuerFlags::RevocableFlag);
    rwa.issuer().set_flag(soroban_sdk::testutils::IssuerFlags::ClawbackEnabledFlag);
    let blnd_a = StellarAssetClient::new(&e, &blnd.address());
    let usdc_a = StellarAssetClient::new(&e, &usdc.address());
    let rwa_a = StellarAssetClient::new(&e, &rwa.address());

    // Comet BLND:USDC 80/20 LP, the backstop token.
    let lp = e.register(comet::WASM, ());
    let lp_c = comet::Client::new(&e, &lp);
    blnd_a.mint(&op, &(1_000_000 * S7));
    usdc_a.mint(&op, &(250 * S7));
    lp_c.init(
        &op,
        &vec![&e, blnd.address(), usdc.address()],
        &vec![&e, 8_000_000, 2_000_000],
        &vec![&e, 1_000_000 * S7, 250 * S7],
        &30_000,
    );

    // Emitter, backstop and pool factory (their addresses reference each other).
    let backstop_id = Address::generate(&e);
    let factory_id = Address::generate(&e);
    let emitter_id = e.register(emitter::WASM, ());
    emitter::Client::new(&e, &emitter_id).initialize(&blnd.address(), &backstop_id, &lp);
    e.register_at(
        &backstop_id,
        backstop::WASM,
        (lp.clone(), emitter_id, blnd.address(), usdc.address(), factory_id.clone(), soroban_sdk::Vec::<(Address, i128)>::new(&e)),
    );
    let pool_hash = e.deployer().upload_contract_wasm(blend::WASM);
    e.register_at(
        &factory_id,
        factory::WASM,
        (factory::PoolInitMeta { backstop: backstop_id.clone(), blnd_id: blnd.address(), pool_hash },),
    );

    // Price feed: in tests USDC uses a NAV source too (on testnet it's Reflector).
    let oracle_id = e.register(NavOracle, (op.clone(), op.clone()));
    let oracle = NavOracleClient::new(&e, &oracle_id);
    oracle.set_source(&usdc.address(), &Source::Nav);
    oracle.set_source(&rwa.address(), &Source::Nav);
    oracle.publish_nav(&usdc.address(), &S7);
    oracle.publish_nav(&rwa.address(), &S7);

    // Blend pool: USDC reserve and the RWA at the issuer's 50% collateral factor.
    let pool_id = factory::Client::new(&e, &factory_id).deploy(
        &op,
        &String::from_str(&e, "DELI26"),
        &BytesN::from_array(&e, &[7; 32]),
        &oracle_id,
        &1_000_000,
        &4,
        &0,
    );
    let pool = PoolClient::new(&e, &pool_id);
    pool.queue_set_reserve(&usdc.address(), &reserve_cfg(0, 9_500_000, 9_500_000));
    pool.set_reserve(&usdc.address());
    pool.queue_set_reserve(&rwa.address(), &reserve_cfg(1, 5_000_000, 5_000_000));
    pool.set_reserve(&rwa.address());

    // Fund the backstop with all LP shares and open the pool.
    let shares = TokenClient::new(&e, &lp).balance(&op);
    backstop::Client::new(&e, &backstop_id).deposit(&op, &pool_id, &shares);
    pool.set_status(&0);

    // Hand pool admin to the guard.
    let guard_id = e.register(
        Guard,
        (
            op.clone(),
            Config {
                pool: pool_id.clone(),
                rwa: rwa.address(),
                debt_asset: usdc.address(),
                oracle: oracle_id.clone(),
                max_nav_age: DAY,
                shortfall_tolerance: 10,
            },
        ),
    );
    let guard = GuardClient::new(&e, &guard_id);
    pool.propose_admin(&guard_id);
    guard.accept_pool_admin();
    guard.attest_issuer(&true, &true, &true);
    guard.set_liquidity_score(&60);

    // Lender supplies USDC; borrower posts 1,000 RWA and borrows 400 USDC.
    let lender = Address::generate(&e);
    usdc_a.mint(&lender, &(10_000 * S7));
    pool.submit(&lender, &lender, &lender, &vec![&e, Request { request_type: 0, address: usdc.address(), amount: 10_000 * S7 }]);

    let borrower = Address::generate(&e);
    let liquidator = Address::generate(&e);
    for who in [&pool_id, &borrower, &liquidator] {
        rwa_a.set_authorized(who, &true);
    }
    rwa_a.mint(&borrower, &(1_000 * S7));
    pool.submit(
        &borrower,
        &borrower,
        &borrower,
        &vec![
            &e,
            Request { request_type: 2, address: rwa.address(), amount: 1_000 * S7 },
            Request { request_type: 4, address: usdc.address(), amount: 400 * S7 },
        ],
    );
    usdc_a.mint(&liquidator, &(1_000 * S7));

    Fx {
        rwa_t: TokenClient::new(&e, &rwa.address()),
        e,
        pool,
        guard,
        oracle,
        rwa: rwa_a,
        usdc: usdc_a,
        borrower,
        liquidator,
    }
}

fn advance(e: &Env, secs: u64, ledgers: u32) {
    e.ledger().with_mut(|l| {
        l.timestamp += secs;
        l.sequence_number += ledgers;
    });
}

#[test]
fn healthy_market_stays_active() {
    let f = setup();
    let r = f.guard.sync();
    // clawback 25 + revocable 15 + auth required 5 + fresh NAV 0 + (100-60)/5
    assert_eq!(r.risk.score, 53);
    assert!(!r.risk.frozen);
    assert_eq!(r.risk.shortfall, 0);
    assert_eq!(r.status_after, STATUS_ADMIN_ACTIVE);
    assert_eq!(f.rwa_t.balance(&f.pool.address), 1_000 * S7);
}

#[test]
fn issuer_freeze_freezes_pool_and_blocks_liquidation() {
    let f = setup();
    f.rwa.set_authorized(&f.pool.address, &false);
    let r = f.guard.sync();
    assert!(r.risk.frozen);
    assert_eq!(r.risk.score, 100);
    assert_eq!(r.status_after, STATUS_ADMIN_FROZEN);
    // Blend now refuses new borrowing.
    let more = vec![&f.e, Request { request_type: 4, address: f.usdc.address.clone(), amount: S7 }];
    assert!(f.pool.try_submit(&f.borrower, &f.borrower, &f.borrower, &more).is_err());
    // The guard's route refuses to liquidate frozen collateral.
    f.oracle.publish_nav(&f.rwa.address, &(S7 / 2));
    assert!(f.guard.try_start_liquidation(&f.borrower, &100).is_err());

    // Issuer lifts the freeze: the guard reopens the pool it closed.
    f.rwa.set_authorized(&f.pool.address, &true);
    let r = f.guard.sync();
    assert!(!r.risk.frozen);
    assert_eq!(r.status_after, STATUS_ADMIN_ACTIVE);
}

#[test]
fn clawback_from_pool_is_detected_as_shortfall() {
    let f = setup();
    f.rwa.clawback(&f.pool.address, &(300 * S7));
    let r = f.guard.sync();
    assert_eq!(r.risk.shortfall, 300 * S7);
    assert_eq!(r.status_after, STATUS_ADMIN_FROZEN);
    assert!(f.guard.try_start_liquidation(&f.borrower, &100).is_err());
}

#[test]
fn stale_nav_puts_pool_on_ice_until_republished() {
    let f = setup();
    advance(&f.e, DAY + 1, 100);
    f.oracle.publish_nav(&f.usdc.address, &S7);
    let r = f.guard.sync();
    assert!(r.risk.nav_stale);
    assert_eq!(r.status_after, STATUS_ADMIN_ON_ICE);
    f.oracle.publish_nav(&f.rwa.address, &S7);
    assert_eq!(f.guard.sync().status_after, STATUS_ADMIN_ACTIVE);
}

#[test]
fn liquidation_route_pays_only_issuer_authorized_liquidators() {
    let f = setup();
    // NAV halves: 1,000 RWA x 0.50 x 50% = 250 borrowing power < 400 debt.
    f.oracle.publish_nav(&f.rwa.address, &(S7 / 2));
    f.guard.start_liquidation(&f.borrower, &100);
    advance(&f.e, 1_000, 200); // let the Dutch auction reach full lot

    let stranger = Address::generate(&f.e);
    f.usdc.mint(&stranger, &(1_000 * S7));
    assert_eq!(
        f.guard.try_fill_liquidation(&stranger, &f.borrower, &(500 * S7)).err().unwrap().unwrap(),
        GuardError::NotAuthorizedByIssuer.into()
    );

    f.oracle.publish_nav(&f.usdc.address, &S7);
    let seized = f.guard.fill_liquidation(&f.liquidator, &f.borrower, &(500 * S7));
    assert!(seized > 0);
    assert_eq!(f.rwa_t.balance(&f.liquidator), seized);
}

#[test]
fn ageing_but_fresh_nav_keeps_pool_active() {
    let f = setup();
    advance(&f.e, DAY - 60, 100);
    f.oracle.publish_nav(&f.usdc.address, &S7);
    let r = f.guard.sync();
    assert!(!r.risk.nav_stale);
    assert_eq!(r.status_after, STATUS_ADMIN_ACTIVE);
}

#[test]
fn guard_can_hand_pool_admin_back() {
    let f = setup();
    let next = Address::generate(&f.e);
    f.guard.propose_pool_admin(&next);
    f.pool.accept_admin();
    assert_eq!(f.pool.get_admin(), next);
}
