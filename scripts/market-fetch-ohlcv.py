"""Export closed spot candles through CCXT for the Admin Market import form."""

import argparse
import json
import math
import sys
import time


INTERVAL_SECONDS = {"1h": 3600, "4h": 14400, "1d": 86400, "1w": 604800}
EXCHANGES = ("kraken", "coinbase", "bybit")


def closed_candles(rows, interval, now):
    candles = {}
    for timestamp, *values in rows:
        if not isinstance(timestamp, int) or timestamp < 1000 or len(values) != 5:
            continue
        start = timestamp // 1000
        if start + INTERVAL_SECONDS[interval] > now:
            continue
        opening, high, low, closing, volume = values
        prices = (opening, high, low, closing)
        if not all(isinstance(p, (int, float)) and math.isfinite(p) and 1e-12 <= p <= 1e16 for p in prices):
            continue
        if low > min(opening, closing) or high < max(opening, closing):
            continue
        candle = dict(time=start, open=opening, high=high, low=low, close=closing)
        if isinstance(volume, (int, float)) and math.isfinite(volume) and 0 <= volume <= 1e16:
            candle["volume"] = volume
        candles[start] = candle
    return [candles[start] for start in sorted(candles)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("exchange", choices=EXCHANGES)
    parser.add_argument("symbol", help="CCXT spot pair, such as BTC/USD")
    parser.add_argument("interval", choices=INTERVAL_SECONDS)
    parser.add_argument("--limit", type=int, default=300, choices=range(2, 501), metavar="2–500")
    args = parser.parse_args()
    try:
        import ccxt
    except ImportError:
        parser.exit(2, "Install the optional CCXT Python package in your local environment.\n")
    exchange = getattr(ccxt, args.exchange)({"enableRateLimit": True, "timeout": 15000})
    try:
        market = exchange.load_markets().get(args.symbol)
        if not market or not market.get("spot") or not exchange.has.get("fetchOHLCV"):
            parser.exit(2, "Choose a supported spot pair with historical candles.\n")
        rows = exchange.fetch_ohlcv(args.symbol, args.interval, limit=args.limit)
    except ccxt.BaseError as error:
        parser.exit(1, f"The exchange did not return the requested history ({type(error).__name__}).\n")
    candles = closed_candles(rows, args.interval, int(time.time()))
    if not candles:
        parser.exit(1, "The exchange returned no valid closed candles.\n")
    json.dump(candles, sys.stdout, allow_nan=False, separators=(",", ":"))
    print()


if __name__ == "__main__":
    main()
