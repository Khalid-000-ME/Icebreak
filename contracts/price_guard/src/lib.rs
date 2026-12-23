#![no_std]
//! # price_guard
//!
//! A multi-source price feed for market assets such as USDC. It reads every
//! configured oracle (Reflector, RedStone, Chainlink), drops readings older than
//! `max_age`, and returns the **median** of the fresh ones, but only if at
//! least `min_sources` are fresh and every fresh reading is within
//! `max_deviation_bps` of that median. Otherwise it returns no price.
//!
//! It fails closed on purpose: Blend can't price anything from a single
//! unconfirmed feed, so borrowing and liquidation stop rather than run on a
//! feed that may be wrong.
//!
//! It answers the Reflector / SEP-40 calls `decimals()` and `lastprice(asset)`,
//! so `nav_oracle` can use it as a drop-in `Source::Reflector` for USDC.

use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, panic_with_error, Address, BytesN, Env,
    String, Symbol, Vec, I256, U256,
};

/// Decimals of every price this contract returns (same as Reflector).
pub const DECIMALS: u32 = 14;
const TTL_LOW: u32 = 100_000;
const TTL_HIGH: u32 = 500_000;

/// SEP-40 asset, as Reflector and nav_oracle define it.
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

/// One upstream oracle and how to ask it for this asset.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Feed {
    /// Reflector contract and the symbol it quotes (e.g. "USDC").
    Reflector(Address, Symbol),
    /// RedStone push adapter and its feed id (e.g. "USDC"). Prices have 8 decimals.
    RedStone(Address, String),
    /// Chainlink Data Feeds proxy and the feed's 32-byte id (e.g. USDC/USD). Read at 18 decimals.
    Chainlink(Address, BytesN<32>),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    /// The symbol this guard prices, e.g. "USDC". Other assets get no price.
    pub symbol: Symbol,
    pub feeds: Vec<Feed>,
    /// Readings older than this many seconds are ignored.
    pub max_age: u64,
    /// Fewest fresh readings needed to return a price.
    pub min_sources: u32,
    /// Largest allowed distance of any fresh reading from the median, in basis points.
    pub max_deviation_bps: u32,
}

/// One feed's reading, for dashboards: price in `DECIMALS`, timestamp in seconds.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reading {
    pub feed: Feed,
    pub price: i128,
    pub timestamp: u64,
    pub fresh: bool,
    /// False when the feed could not be read at all.
    pub ok: bool,
}

#[contracttype]
enum Key {
    Admin,
    Config,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum PriceGuardError {
    BadConfig = 1,
}

#[contractclient(name = "ReflectorClient")]
pub trait Reflector {
    fn decimals(e: Env) -> u32;
    fn lastprice(e: Env, asset: Asset) -> Option<PriceData>;
}

/// RedStone push adapter record (prices 8 decimals, timestamps in milliseconds).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RedStonePriceData {
    pub package_timestamp: u64,
    pub price: U256,
    pub write_timestamp: u64,
}

#[contractclient(name = "RedStoneClient")]
pub trait RedStone {
    fn read_price_data_for_feed(e: Env, feed_id: String) -> RedStonePriceData;
}

const REDSTONE_DECIMALS: u32 = 8;

/// One round of a Chainlink Data Feed on Stellar: the answer at the requested decimals, timestamp in seconds.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ChainlinkRound {
    pub answer: I256,
    pub round_id: u64,
    pub timestamp: u64,
}

#[contractclient(name = "ChainlinkClient")]
pub trait Chainlink {
    fn latest_round(e: Env, data_id: BytesN<32>, decimals: u32) -> ChainlinkRound;
}

/// Chainlink stores answers at 18 decimals; asking for fewer needs Chainlink's approval, so read all 18.
const CHAINLINK_DECIMALS: u32 = 18;

/// Rescale a price from `from` decimals to `to` decimals.
pub fn rescale(price: i128, from: u32, to: u32) -> i128 {
    if from > to {
        price / 10i128.pow(from - to)
    } else {
        price * 10i128.pow(to - from)
    }
}

/// Oracle timestamps may be seconds or milliseconds; return seconds.
pub fn to_seconds(ts: u64) -> u64 {
    if ts > 100_000_000_000 {
        ts / 1000
    } else {
        ts
    }
}

/// Read one feed. Any failure (trap, missing price, overflow) is reported as not ok,
/// never as a panic, so one broken oracle can't take the guard down by itself.
fn read(e: &Env, c: &Config, f: &Feed) -> Reading {
    let now = e.ledger().timestamp();
    let got: Option<(i128, u64)> = match f {
        Feed::Reflector(addr, sym) => {
            let rc = ReflectorClient::new(e, addr);
            match (rc.try_decimals(), rc.try_lastprice(&Asset::Other(sym.clone()))) {
                (Ok(Ok(d)), Ok(Ok(Some(pd)))) => Some((rescale(pd.price, d, DECIMALS), to_seconds(pd.timestamp))),
                _ => None,
            }
        }
        Feed::RedStone(addr, id) => match RedStoneClient::new(e, addr).try_read_price_data_for_feed(id) {
            Ok(Ok(pd)) => pd
                .price
                .to_u128()
                .filter(|p| *p <= i128::MAX as u128)
                .map(|p| (rescale(p as i128, REDSTONE_DECIMALS, DECIMALS), to_seconds(pd.package_timestamp))),
            _ => None,
        },
        Feed::Chainlink(addr, id) => match ChainlinkClient::new(e, addr).try_latest_round(id, &CHAINLINK_DECIMALS) {
            Ok(Ok(r)) => r.answer.to_i128().map(|p| (rescale(p, CHAINLINK_DECIMALS, DECIMALS), to_seconds(r.timestamp))),
            _ => None,
        },
    };
    match got {
        Some((price, ts)) if price > 0 => Reading {
            feed: f.clone(),
            price,
            timestamp: ts,
            fresh: ts <= now && now - ts <= c.max_age,
            ok: true,
        },
        _ => Reading { feed: f.clone(), price: 0, timestamp: 0, fresh: false, ok: false },
    }
}

/// Median of a non-empty list (mean of the middle two for an even count).
pub fn median(e: &Env, prices: &Vec<i128>) -> i128 {
    let mut v: Vec<i128> = Vec::new(e);
    for p in prices.iter() {
        // insertion sort: feeds are few
        let mut i = 0;
        while i < v.len() && v.get_unchecked(i) < p {
            i += 1;
        }
        v.insert(i, p);
    }
    let n = v.len();
    if n % 2 == 1 {
        v.get_unchecked(n / 2)
    } else {
        (v.get_unchecked(n / 2 - 1) + v.get_unchecked(n / 2)) / 2
    }
}

fn cfg(e: &Env) -> Config {
    e.storage().instance().extend_ttl(TTL_LOW, TTL_HIGH);
    e.storage().instance().get(&Key::Config).unwrap()
}

fn check(e: &Env, c: &Config) {
    if c.feeds.is_empty() || c.min_sources == 0 || c.min_sources > c.feeds.len() || c.max_age == 0 {
        panic_with_error!(e, PriceGuardError::BadConfig);
    }
}

#[contract]
pub struct PriceGuard;

#[contractimpl]
impl PriceGuard {
    pub fn __constructor(e: Env, admin: Address, config: Config) {
        check(&e, &config);
        e.storage().instance().set(&Key::Admin, &admin);
        e.storage().instance().set(&Key::Config, &config);
    }

    /// Replace the feed list or limits, for example to add a third oracle.
    pub fn set_config(e: Env, config: Config) {
        let admin: Address = e.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        check(&e, &config);
        e.storage().instance().set(&Key::Config, &config);
    }

    pub fn config(e: Env) -> Config {
        cfg(&e)
    }

    /// Every feed's current reading, fresh or not. For dashboards and audits.
    pub fn readings(e: Env) -> Vec<Reading> {
        let c = cfg(&e);
        let mut out = Vec::new(&e);
        for f in c.feeds.iter() {
            out.push_back(read(&e, &c, &f));
        }
        out
    }

    pub fn decimals(_e: Env) -> u32 {
        DECIMALS
    }

    /// Median of the fresh feeds, or None if too few are fresh or they disagree.
    /// The timestamp is the oldest fresh reading's, so freshness is never overstated.
    pub fn lastprice(e: Env, asset: Asset) -> Option<PriceData> {
        let c = cfg(&e);
        if asset != Asset::Other(c.symbol.clone()) {
            return None;
        }
        let mut prices = Vec::new(&e);
        let mut oldest = u64::MAX;
        for f in c.feeds.iter() {
            let r = read(&e, &c, &f);
            if r.ok && r.fresh {
                prices.push_back(r.price);
                oldest = oldest.min(r.timestamp);
            }
        }
        if prices.len() < c.min_sources {
            return None;
        }
        let mid = median(&e, &prices);
        for p in prices.iter() {
            let diff = (p - mid).abs();
            if diff * 10_000 > mid * c.max_deviation_bps as i128 {
                return None;
            }
        }
        Some(PriceData { price: mid, timestamp: oldest })
    }
}

#[cfg(test)]
mod test;
