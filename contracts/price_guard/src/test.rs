extern crate std;

use super::*;
use soroban_sdk::{contract, contractimpl, symbol_short, testutils::Ledger, vec, BytesN, Env, String, I256, U256};

// Test doubles of the upstream oracles, holding a settable price.

#[contract]
pub struct MockReflector;

#[contractimpl]
impl MockReflector {
    pub fn set(e: Env, price: i128, ts: u64) {
        e.storage().instance().set(&0u32, &(price, ts));
    }
    pub fn decimals(_e: Env) -> u32 {
        14
    }
    pub fn lastprice(e: Env, _asset: Asset) -> Option<PriceData> {
        e.storage()
            .instance()
            .get::<u32, (i128, u64)>(&0)
            .map(|(price, timestamp)| PriceData { price, timestamp })
    }
}

#[contract]
pub struct MockRedStone;

#[contractimpl]
impl MockRedStone {
    pub fn set(e: Env, price: u128, ts_ms: u64) {
        e.storage().instance().set(&0u32, &(price, ts_ms));
    }
    pub fn read_price_data_for_feed(e: Env, _feed_id: String) -> RedStonePriceData {
        let (p, ts): (u128, u64) = e.storage().instance().get(&0u32).unwrap();
        RedStonePriceData { package_timestamp: ts, price: U256::from_u128(&e, p), write_timestamp: ts }
    }
}

/// Chainlink proxy double: answers at whatever decimals are asked, from a price stored at 18; no data → error.
#[contract]
pub struct MockChainlink;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum MockProxyError {
    NoDataPresent = 50,
}

#[contractimpl]
impl MockChainlink {
    pub fn set(e: Env, price_18: i128, ts: u64) {
        e.storage().instance().set(&0u32, &(price_18, ts));
    }
    pub fn latest_round(e: Env, _data_id: BytesN<32>, decimals: u32) -> Result<ChainlinkRound, MockProxyError> {
        let (p, ts): (i128, u64) = e.storage().instance().get(&0u32).ok_or(MockProxyError::NoDataPresent)?;
        let p = rescale(p, 18, decimals);
        Ok(ChainlinkRound { answer: I256::from_i128(&e, p), round_id: 1, timestamp: ts })
    }
}

const NOW: u64 = 1_800_000_000;
const ONE_14: i128 = 100_000_000_000_000; // 1.0 at 14 decimals
const ONE_8: u128 = 100_000_000; // 1.0 at 8 decimals
const ONE_18: i128 = 1_000_000_000_000_000_000; // 1.0 at 18 decimals

struct T<'a> {
    e: Env,
    pg: PriceGuardClient<'a>,
    refl: MockReflectorClient<'a>,
    rs: MockRedStoneClient<'a>,
}

fn setup() -> T<'static> {
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_timestamp(NOW);
    let refl_id = e.register(MockReflector, ());
    let rs_id = e.register(MockRedStone, ());
    let sym = symbol_short!("USDC");
    let config = Config {
        symbol: sym.clone(),
        feeds: vec![
            &e,
            Feed::Reflector(refl_id.clone(), sym.clone()),
            Feed::RedStone(rs_id.clone(), String::from_str(&e, "USDC")),
        ],
        max_age: 3600,
        min_sources: 2,
        max_deviation_bps: 200,
    };
    let admin = Address::generate(&e);
    let pg_id = e.register(PriceGuard, (admin, config));
    T {
        pg: PriceGuardClient::new(&e, &pg_id),
        refl: MockReflectorClient::new(&e, &refl_id),
        rs: MockRedStoneClient::new(&e, &rs_id),
        e,
    }
}

use soroban_sdk::testutils::Address as _;

fn usdc(e: &Env) -> Asset {
    Asset::Other(Symbol::new(e, "USDC"))
}

#[test]
fn agreeing_fresh_feeds_give_their_median_and_oldest_timestamp() {
    let t = setup();
    t.refl.set(&(ONE_14 - ONE_14 / 1000), &(NOW - 100)); // 0.999, seconds
    t.rs.set(&(ONE_8 + ONE_8 / 1000), &((NOW - 10) * 1000)); // 1.001, milliseconds
    let p = t.pg.lastprice(&usdc(&t.e)).unwrap();
    assert_eq!(p.price, ONE_14);
    assert_eq!(p.timestamp, NOW - 100);
    assert_eq!(t.pg.decimals(), 14);
}

#[test]
fn feeds_that_disagree_give_no_price() {
    let t = setup();
    t.refl.set(&ONE_14, &NOW);
    t.rs.set(&(ONE_8 * 95 / 100), &(NOW * 1000)); // 0.95: 2.5 % from the median
    assert_eq!(t.pg.lastprice(&usdc(&t.e)), None);
}

#[test]
fn a_stale_feed_leaves_too_few_sources_and_gives_no_price() {
    let t = setup();
    t.refl.set(&ONE_14, &(NOW - 3601));
    t.rs.set(&ONE_8, &(NOW * 1000));
    assert_eq!(t.pg.lastprice(&usdc(&t.e)), None);
    let r = t.pg.readings();
    assert!(r.get(0).unwrap().ok && !r.get(0).unwrap().fresh);
    assert!(r.get(1).unwrap().fresh);
}

#[test]
fn a_feed_with_no_price_gives_no_price() {
    let t = setup();
    t.rs.set(&ONE_8, &(NOW * 1000)); // Reflector never set: returns None
    assert_eq!(t.pg.lastprice(&usdc(&t.e)), None);
    assert!(!t.pg.readings().get(0).unwrap().ok);
}

#[test]
fn another_asset_gives_no_price() {
    let t = setup();
    t.refl.set(&ONE_14, &NOW);
    t.rs.set(&ONE_8, &(NOW * 1000));
    assert_eq!(t.pg.lastprice(&Asset::Other(Symbol::new(&t.e, "EURC"))), None);
}

#[test]
fn one_of_two_is_enough_only_if_configured() {
    let t = setup();
    t.rs.set(&ONE_8, &(NOW * 1000));
    let mut c = t.pg.config();
    c.min_sources = 1;
    t.pg.set_config(&c);
    assert_eq!(t.pg.lastprice(&usdc(&t.e)).unwrap().price, ONE_14);
}

#[test]
#[should_panic]
fn min_sources_above_feed_count_is_refused() {
    let t = setup();
    let mut c = t.pg.config();
    c.min_sources = 3;
    t.pg.set_config(&c);
}

#[test]
fn median_of_odd_and_even() {
    let e = Env::default();
    assert_eq!(median(&e, &vec![&e, 3i128, 1, 2]), 2);
    assert_eq!(median(&e, &vec![&e, 4i128, 1, 3, 2]), 2);
}


// ---------- three sources: Reflector, RedStone and Chainlink, any two enough ----------

struct T3<'a> {
    e: Env,
    pg: PriceGuardClient<'a>,
    refl: MockReflectorClient<'a>,
    rs: MockRedStoneClient<'a>,
    cl: MockChainlinkClient<'a>,
}

fn setup3() -> T3<'static> {
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_timestamp(NOW);
    let refl_id = e.register(MockReflector, ());
    let rs_id = e.register(MockRedStone, ());
    let cl_id = e.register(MockChainlink, ());
    let sym = symbol_short!("USDC");
    let config = Config {
        symbol: sym.clone(),
        feeds: vec![
            &e,
            Feed::Reflector(refl_id.clone(), sym.clone()),
            Feed::RedStone(rs_id.clone(), String::from_str(&e, "USDC")),
            Feed::Chainlink(cl_id.clone(), BytesN::from_array(&e, &[7u8; 32])),
        ],
        max_age: 3600,
        min_sources: 2,
        max_deviation_bps: 200,
    };
    let pg_id = e.register(PriceGuard, (Address::generate(&e), config));
    T3 {
        pg: PriceGuardClient::new(&e, &pg_id),
        refl: MockReflectorClient::new(&e, &refl_id),
        rs: MockRedStoneClient::new(&e, &rs_id),
        cl: MockChainlinkClient::new(&e, &cl_id),
        e,
    }
}

#[test]
fn chainlink_reading_is_rescaled_from_18_to_14_decimals() {
    let t = setup3();
    t.cl.set(&(ONE_18 * 9998 / 10_000), &(NOW - 60));
    let r = t.pg.readings().get_unchecked(2);
    assert!(r.ok && r.fresh);
    assert_eq!(r.price, ONE_14 * 9998 / 10_000);
    assert_eq!(r.timestamp, NOW - 60);
}

#[test]
fn three_agreeing_feeds_give_the_middle_one() {
    let t = setup3();
    t.refl.set(&(ONE_14 * 10_010 / 10_000), &(NOW - 10));
    t.rs.set(&ONE_8, &((NOW - 20) * 1000));
    t.cl.set(&(ONE_18 * 9_995 / 10_000), &(NOW - 30));
    let p = t.pg.lastprice(&usdc(&t.e)).unwrap();
    assert_eq!(p.price, ONE_14);
    assert_eq!(p.timestamp, NOW - 30);
}

#[test]
fn with_three_feeds_one_stale_feed_still_leaves_a_price() {
    let t = setup3();
    t.refl.set(&ONE_14, &(NOW - 10));
    t.rs.set(&ONE_8, &((NOW - 7200) * 1000)); // older than max_age
    t.cl.set(&ONE_18, &(NOW - 30));
    let p = t.pg.lastprice(&usdc(&t.e)).unwrap();
    assert_eq!(p.price, ONE_14);
}

#[test]
fn a_chainlink_feed_with_no_data_is_skipped_not_fatal() {
    let t = setup3();
    t.refl.set(&ONE_14, &(NOW - 10));
    t.rs.set(&ONE_8, &((NOW - 20) * 1000));
    // Chainlink never set: the proxy returns NoDataPresent
    assert!(!t.pg.readings().get_unchecked(2).ok);
    assert_eq!(t.pg.lastprice(&usdc(&t.e)).unwrap().price, ONE_14);
}

#[test]
fn a_diverging_chainlink_feed_gives_no_price() {
    let t = setup3();
    t.refl.set(&ONE_14, &(NOW - 10));
    t.rs.set(&ONE_8, &((NOW - 20) * 1000));
    t.cl.set(&(ONE_18 * 9_500 / 10_000), &(NOW - 30)); // 5% off the median
    assert_eq!(t.pg.lastprice(&usdc(&t.e)), None);
}

#[test]
fn two_of_three_stale_gives_no_price() {
    let t = setup3();
    t.refl.set(&ONE_14, &(NOW - 10));
    t.rs.set(&ONE_8, &((NOW - 7200) * 1000));
    t.cl.set(&ONE_18, &(NOW - 7200));
    assert_eq!(t.pg.lastprice(&usdc(&t.e)), None);
}

#[test]
fn set_config_needs_the_admins_signature() {
    let t = setup();
    let c = t.pg.config();
    t.e.set_auths(&[]); // no mocked signatures from here on
    assert!(t.pg.try_set_config(&c).is_err());
}
