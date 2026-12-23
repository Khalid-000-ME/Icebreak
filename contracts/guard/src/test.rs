#![cfg(test)]
//! Runs against Blend's own v2 wasm (fetched from testnet, hashes in
//! wasm/SHA256SUMS) and real Stellar Asset Contracts with issuer flags.
use super::*;
use nav_oracle::{NavOracle, NavOracleClient, Source};
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger, LedgerInfo},
    Event as _,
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

/// Shared Blend protocol instance (one backstop, factory and oracle).
struct Infra<'a> {
    op: Address,
    factory: Address,
    backstop: Address,
    lp: Address,
    blnd: StellarAssetClient<'a>,
    usdc: StellarAssetClient<'a>,
    oracle: NavOracleClient<'a>,
}

/// One guarded market: a regulated RWA, its Blend pool and its guard.
struct Fx<'a> {
    e: Env,
    infra: Infra<'a>,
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

    // Tokens: BLND and USDC (each market adds its own regulated RWA).
    let blnd = e.register_stellar_asset_contract_v2(op.clone());
    let usdc = e.register_stellar_asset_contract_v2(op.clone());
    let blnd_a = StellarAssetClient::new(&e, &blnd.address());
    let usdc_a = StellarAssetClient::new(&e, &usdc.address());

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

    let oracle_id = e.register(NavOracle, (op.clone(), op.clone()));
    let oracle = NavOracleClient::new(&e, &oracle_id);
    oracle.set_source(&usdc.address(), &Source::Nav);
    oracle.publish_nav(&usdc.address(), &S7);

    let infra = Infra {
        op,
        factory: factory_id,
        backstop: backstop_id,
        lp,
        blnd: blnd_a,
        usdc: usdc_a,
        oracle,
    };
    market(e, infra, "DELI26", 7)
}

/// Deploy a guarded market on the shared Blend instance: a regulated RWA
/// (auth required + revocable + clawback), a pool with the RWA at a 50%
/// collateral factor, a funded backstop, a lender, a borrower (1,000 RWA,
/// 400 USDC borrowed) and an issuer-authorized liquidator.
fn market<'a>(e: Env, infra: Infra<'a>, name: &str, salt: u8) -> Fx<'a> {
    let op = infra.op.clone();
    let usdc = infra.usdc.address.clone();
    let rwa_sac = e.register_stellar_asset_contract_v2(op.clone());
    rwa_sac.issuer().set_flag(soroban_sdk::testutils::IssuerFlags::RequiredFlag);
    rwa_sac.issuer().set_flag(soroban_sdk::testutils::IssuerFlags::RevocableFlag);
    rwa_sac.issuer().set_flag(soroban_sdk::testutils::IssuerFlags::ClawbackEnabledFlag);
    let rwa = rwa_sac.address();
    let rwa_a = StellarAssetClient::new(&e, &rwa);

    // In tests USDC is priced by the NAV source too (on testnet it's Reflector).
    let oracle = NavOracleClient::new(&e, &infra.oracle.address);
    oracle.set_source(&rwa, &Source::Nav);
    oracle.publish_nav(&rwa, &S7);

    let pool_id = factory::Client::new(&e, &infra.factory).deploy(
        &op,
        &String::from_str(&e, name),
        &BytesN::from_array(&e, &[salt; 32]),
        &oracle.address,
        &1_000_000,
        &4,
        &0,
    );
    let pool = PoolClient::new(&e, &pool_id);
    pool.queue_set_reserve(&usdc, &reserve_cfg(0, 9_500_000, 9_500_000));
    pool.set_reserve(&usdc);
    pool.queue_set_reserve(&rwa, &reserve_cfg(1, 5_000_000, 5_000_000));
    pool.set_reserve(&rwa);

    // Fresh backstop LP for this pool: join the comet with new BLND + USDC.
    let lp = comet::Client::new(&e, &infra.lp);
    infra.blnd.mint(&op, &(2_000_000 * S7));
    infra.usdc.mint(&op, &(500 * S7));
    lp.join_pool(&(100 * S7), &vec![&e, 2_000_000 * S7, 500 * S7], &op);
    let shares = TokenClient::new(&e, &infra.lp).balance(&op);
    backstop::Client::new(&e, &infra.backstop).deposit(&op, &pool_id, &shares);
    pool.set_status(&0);

    let guard_id = e.register(
        Guard,
        (
            op.clone(),
            Config {
                pool: pool_id.clone(),
                rwa: rwa.clone(),
                debt_asset: usdc.clone(),
                oracle: oracle.address.clone(),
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

    let lender = Address::generate(&e);
    infra.usdc.mint(&lender, &(10_000 * S7));
    pool.submit(&lender, &lender, &lender, &vec![&e, Request { request_type: 0, address: usdc.clone(), amount: 10_000 * S7 }]);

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
            Request { request_type: 2, address: rwa.clone(), amount: 1_000 * S7 },
            Request { request_type: 4, address: usdc.clone(), amount: 400 * S7 },
        ],
    );
    infra.usdc.mint(&liquidator, &(1_000 * S7));

    Fx {
        rwa_t: TokenClient::new(&e, &rwa),
        usdc: StellarAssetClient::new(&e, &usdc),
        e,
        pool,
        guard,
        oracle,
        rwa: rwa_a,
        borrower,
        liquidator,
        infra,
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

#[test]
fn two_markets_on_one_blend_instance_are_guarded_independently() {
    let a = setup();
    // Second market (DEMO26) on the same backstop, factory and oracle.
    let infra = Infra {
        op: a.infra.op.clone(),
        factory: a.infra.factory.clone(),
        backstop: a.infra.backstop.clone(),
        lp: a.infra.lp.clone(),
        blnd: StellarAssetClient::new(&a.e, &a.infra.blnd.address),
        usdc: StellarAssetClient::new(&a.e, &a.infra.usdc.address),
        oracle: NavOracleClient::new(&a.e, &a.infra.oracle.address),
    };
    let b = market(a.e.clone(), infra, "DEMO26", 9);
    assert_ne!(a.pool.address, b.pool.address);

    // Freezing DEMO26 freezes only DEMO26's pool.
    b.rwa.set_authorized(&b.pool.address, &false);
    assert_eq!(b.guard.sync().status_after, STATUS_ADMIN_FROZEN);
    assert_eq!(a.guard.sync().status_after, STATUS_ADMIN_ACTIVE);

    // A NAV drop on DEMO26 makes only DEMO26's borrower liquidatable.
    b.rwa.set_authorized(&b.pool.address, &true);
    b.guard.sync();
    b.oracle.publish_nav(&b.rwa.address, &(S7 / 2));
    b.guard.start_liquidation(&b.borrower, &100);
    assert!(a.guard.try_start_liquidation(&a.borrower, &100).is_err());
}

#[test]
fn status_changes_emit_an_event() {
    let f = setup();
    f.rwa.set_authorized(&f.pool.address, &false);
    f.guard.sync();
    let evs = f.e.events().all().filter_by_contract(&f.guard.address);
    let want = StatusChanged { before: 0, after: STATUS_ADMIN_FROZEN, score: 100 }
        .to_xdr(&f.e, &f.guard.address);
    assert!(evs.events().contains(&want));
}

#[test]
fn account_without_trustline_is_refused_as_unauthorized() {
    // On testnet an account with no trustline makes the asset contract trap (#13)
    // instead of answering "not authorized"; the guard must still say NotAuthorizedByIssuer.
    let f = setup();
    f.oracle.publish_nav(&f.rwa.address, &(S7 / 2));
    f.guard.start_liquidation(&f.borrower, &100);
    let outsider = Address::from_str(&f.e, "GCS5RUM5745CG6TRXK2W6TP3I5ZF3FDP4E7S2LZFEHWF7Y2NBKIARFD5");
    assert_eq!(
        f.guard.try_fill_liquidation(&outsider, &f.borrower, &(500 * S7)).err().unwrap().unwrap(),
        GuardError::NotAuthorizedByIssuer.into()
    );
}

// The other tests mock every signature. These clear the mocks, so each call must carry the real
// admin's signature: with none, the admin-only calls are refused and the permissionless sync still works.
#[test]
fn admin_calls_are_refused_without_the_admins_signature() {
    let f = setup();
    f.e.set_auths(&[]);
    assert!(f.guard.try_attest_issuer(&true, &true, &true).is_err());
    assert!(f.guard.try_set_liquidity_score(&0).is_err());
    assert!(f.guard.try_propose_pool_admin(&Address::generate(&f.e)).is_err());
}

#[test]
fn anyone_can_call_sync_without_a_signature() {
    let f = setup();
    f.e.set_auths(&[]);
    assert!(f.guard.try_sync().is_ok());
}
