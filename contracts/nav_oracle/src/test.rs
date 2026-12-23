#![cfg(test)]
use super::*;
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, Ledger},
    Address, Env, String, Symbol,
};

/// Test double that answers like Reflector (14 decimals).
#[contract]
struct ReflectorDouble;

#[contractimpl]
impl ReflectorDouble {
    pub fn decimals(_e: Env) -> u32 {
        14
    }
    pub fn lastprice(_e: Env, asset: Asset) -> Option<PriceData> {
        match asset {
            Asset::Other(_) => Some(PriceData { price: 99_982_220_328_841, timestamp: 1_797_801_300 }),
            _ => None,
        }
    }
}

fn setup(e: &Env) -> (NavOracleClient<'_>, Address, Address) {
    e.mock_all_auths();
    e.ledger().set_timestamp(1_797_801_378);
    let admin = Address::generate(e);
    let issuer = Address::generate(e);
    let id = e.register(NavOracle, (admin, issuer.clone()));
    (NavOracleClient::new(e, &id), issuer, e.register(ReflectorDouble, ()))
}

#[test]
fn nav_is_published_with_timestamp() {
    let e = Env::default();
    let (o, _, _) = setup(&e);
    let deli = Address::generate(&e);
    assert_eq!(o.lastprice(&Asset::Stellar(deli.clone())), None);
    o.set_source(&deli, &Source::Nav);
    o.publish_nav(&deli, &10_000_000);
    let p = o.lastprice(&Asset::Stellar(deli)).unwrap();
    assert_eq!(p.price, 10_000_000);
    assert_eq!(p.timestamp, 1_797_801_378);
    assert_eq!(o.decimals(), 7);
}

#[test]
fn reflector_prices_are_rescaled_not_altered() {
    let e = Env::default();
    let (o, _, r) = setup(&e);
    let usdc = Address::generate(&e);
    o.set_source(&usdc, &Source::Reflector(r, Symbol::new(&e, "USDC")));
    let p = o.lastprice(&Asset::Stellar(usdc.clone())).unwrap();
    assert_eq!(p.price, 9_998_222); // 0.99982220328841 at 7 decimals
    assert_eq!(p.timestamp, 1_797_801_300);
    // NAV can't be forced onto a market asset.
    assert!(o.try_publish_nav(&usdc, &1).is_err());
}

#[test]
fn rejects_bad_nav_and_unknown_assets() {
    let e = Env::default();
    let (o, _, _) = setup(&e);
    let a = Address::generate(&e);
    assert!(o.try_publish_nav(&a, &10_000_000).is_err());
    o.set_source(&a, &Source::Nav);
    assert!(o.try_publish_nav(&a, &0).is_err());
}

#[test]
fn stores_bond_terms() {
    let e = Env::default();
    let (o, _, _) = setup(&e);
    let a = Address::generate(&e);
    let t = BondTerms {
        name: String::from_str(&e, "Corner Deli LLC revenue bond"),
        coupon_bps: 760,
        maturity: 1_830_211_200,
        supply: 100_000_0000000,
        max_ltv_bps: 5000,
    };
    o.set_terms(&a, &t);
    assert_eq!(o.terms(&a), Some(t));
}

#[test]
fn millisecond_timestamps_are_normalised() {
    assert_eq!(to_seconds(1_797_801_300_000), 1_797_801_300);
    assert_eq!(to_seconds(1_797_801_300), 1_797_801_300);
    assert_eq!(rescale(99_982_220_328_841, 14, 7), 9_998_222);
}

#[test]
fn only_the_admin_sets_sources_and_only_the_publisher_publishes() {
    let e = Env::default();
    let (o, _, _) = setup(&e);
    let deli = Address::generate(&e);
    o.set_source(&deli, &Source::Nav);
    e.set_auths(&[]); // no mocked signatures from here on
    assert!(o.try_set_source(&Address::generate(&e), &Source::Nav).is_err());
    assert!(o.try_publish_nav(&deli, &10_000_000).is_err());
    assert_eq!(o.lastprice(&Asset::Stellar(deli)), None);
}
