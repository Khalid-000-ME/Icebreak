#![no_std]
//! SEP-40 price feed for a Blend pool that holds a tokenized real-world asset.
//!
//! A Blend pool reads every reserve price from a single oracle. This contract is
//! that oracle:
//! * **NAV assets** (the RWA): the issuer's publisher key posts the net asset
//!   value per token. The NAV is stored with its timestamp, and the issuer's
//!   bond terms are kept next to it.
//! * **Market assets** (USDC, XLM): prices are read live from Reflector and
//!   converted to this feed's decimals. Reflector's own timestamp is passed
//!   through, so staleness is never hidden.
//!
//! Every price is USD-based, with `DECIMALS` decimals.

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    Address, Env, String, Symbol, Vec,
};

pub const DECIMALS: u32 = 7;
const RESOLUTION: u32 = 300;
const TTL_LOW: u32 = 100_000;
const TTL_HIGH: u32 = 500_000;

/// SEP-40 asset.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

/// SEP-40 price record.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BondTerms {
    pub name: String,
    pub coupon_bps: u32,
    /// Unix seconds.
    pub maturity: u64,
    pub supply: i128,
    /// Collateral factor the issuer allows, in basis points.
    pub max_ltv_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Source {
    /// NAV posted by the issuer's publisher.
    Nav,
    /// Reflector contract and the symbol it quotes.
    Reflector(Address, Symbol),
}

#[contracttype]
enum Key {
    Admin,
    Publisher,
    Source(Address),
    Nav(Address),
    Terms(Address),
    Assets,
}

/// The issuer published a NAV.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct NavPublished {
    #[topic]
    pub asset: Address,
    pub nav: i128,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum OracleError {
    UnknownAsset = 1,
    NotNavAsset = 2,
    BadPrice = 3,
}

#[contractclient(name = "ReflectorClient")]
pub trait Reflector {
    fn decimals(e: Env) -> u32;
    fn lastprice(e: Env, asset: Asset) -> Option<PriceData>;
}

#[contract]
pub struct NavOracle;

fn bump(e: &Env) {
    e.storage().instance().extend_ttl(TTL_LOW, TTL_HIGH);
}

fn persist<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(e: &Env, k: &Key, v: &V) {
    e.storage().persistent().set(k, v);
    e.storage().persistent().extend_ttl(k, TTL_LOW, TTL_HIGH);
}

/// Rescale a price from `from` decimals to `to` decimals.
pub fn rescale(price: i128, from: u32, to: u32) -> i128 {
    if from > to {
        price / 10i128.pow(from - to)
    } else {
        price * 10i128.pow(to - from)
    }
}

/// Reflector timestamps are seconds; accept milliseconds too (Protocol 30).
pub fn to_seconds(ts: u64) -> u64 {
    if ts > 100_000_000_000 {
        ts / 1000
    } else {
        ts
    }
}

#[contractimpl]
impl NavOracle {
    /// `admin` configures sources; `publisher` (the issuer) posts NAVs.
    pub fn __constructor(e: Env, admin: Address, publisher: Address) {
        e.storage().instance().set(&Key::Admin, &admin);
        e.storage().instance().set(&Key::Publisher, &publisher);
        e.storage().instance().set(&Key::Assets, &Vec::<Asset>::new(&e));
        bump(&e);
    }

    pub fn set_source(e: Env, asset: Address, source: Source) {
        let admin: Address = e.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        let k = Key::Source(asset.clone());
        if !e.storage().persistent().has(&k) {
            let mut list: Vec<Asset> = e.storage().instance().get(&Key::Assets).unwrap();
            list.push_back(Asset::Stellar(asset.clone()));
            e.storage().instance().set(&Key::Assets, &list);
        }
        persist(&e, &k, &source);
        bump(&e);
    }

    /// Issuer posts the NAV per token (USD, 7 decimals).
    pub fn publish_nav(e: Env, asset: Address, nav: i128) {
        let publisher: Address = e.storage().instance().get(&Key::Publisher).unwrap();
        publisher.require_auth();
        if nav <= 0 {
            panic_with_error!(&e, OracleError::BadPrice);
        }
        match e.storage().persistent().get::<_, Source>(&Key::Source(asset.clone())) {
            Some(Source::Nav) => {}
            Some(_) => panic_with_error!(&e, OracleError::NotNavAsset),
            None => panic_with_error!(&e, OracleError::UnknownAsset),
        }
        let pd = PriceData { price: nav, timestamp: e.ledger().timestamp() };
        persist(&e, &Key::Nav(asset.clone()), &pd);
        bump(&e);
        NavPublished { asset, nav }.publish(&e);
    }

    pub fn set_terms(e: Env, asset: Address, terms: BondTerms) {
        let publisher: Address = e.storage().instance().get(&Key::Publisher).unwrap();
        publisher.require_auth();
        persist(&e, &Key::Terms(asset), &terms);
    }

    pub fn terms(e: Env, asset: Address) -> Option<BondTerms> {
        e.storage().persistent().get(&Key::Terms(asset))
    }

    pub fn source(e: Env, asset: Address) -> Option<Source> {
        e.storage().persistent().get(&Key::Source(asset))
    }

    // ----- SEP-40 -----

    pub fn base(e: Env) -> Asset {
        Asset::Other(Symbol::new(&e, "USD"))
    }

    pub fn assets(e: Env) -> Vec<Asset> {
        e.storage().instance().get(&Key::Assets).unwrap()
    }

    pub fn decimals(_e: Env) -> u32 {
        DECIMALS
    }

    pub fn resolution(_e: Env) -> u32 {
        RESOLUTION
    }

    pub fn lastprice(e: Env, asset: Asset) -> Option<PriceData> {
        let addr = match asset {
            Asset::Stellar(a) => a,
            Asset::Other(_) => return None,
        };
        let k = Key::Source(addr.clone());
        let src: Source = e.storage().persistent().get(&k)?;
        e.storage().persistent().extend_ttl(&k, TTL_LOW, TTL_HIGH);
        match src {
            Source::Nav => e.storage().persistent().get(&Key::Nav(addr)),
            Source::Reflector(r, sym) => {
                let rc = ReflectorClient::new(&e, &r);
                let pd = rc.lastprice(&Asset::Other(sym))?;
                Some(PriceData {
                    price: rescale(pd.price, rc.decimals(), DECIMALS),
                    timestamp: to_seconds(pd.timestamp),
                })
            }
        }
    }

    pub fn price(e: Env, asset: Asset, timestamp: u64) -> Option<PriceData> {
        let p = Self::lastprice(e, asset)?;
        if p.timestamp <= timestamp {
            Some(p)
        } else {
            None
        }
    }
}

#[cfg(test)]
mod test;
