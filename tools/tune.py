"""Grid-search controller gains. Usage: python3 tools/tune.py

A gain set passes if the stick survives a push and the base settles near
center. Settling requires both the stick angle and the liquid slosh to be
quiet (measured in calm air). Survivors are then scored against random gusts:
how many wind seeds they survive and the worst stick tilt. Prints the best sets
(most gust seeds survived, then smallest settling time).
Settings below are search ranges; the sim itself reads src/config.json.
"""
import copy
import itertools

from sim import load_config, simulate

SEARCH = {
    "kTheta": [15, 20, 25, 30, 40],
    "kOmega": [3, 4, 6, 8, 10],
    "kX": [0.5, 1, 2],
    "kV": [1, 1.5, 2.5],
}
SECONDS, PUSH_AT = 20.0, 3.0
SETTLE_THETA, SETTLE_X, SETTLE_SLOSH = 0.01, 0.1, 0.003
GUST_SEEDS, GUST_SECONDS = range(1, 9), 40.0


def evaluate(cfg):
    s, rows = simulate(cfg, SECONDS, push_at=PUSH_AT)
    if s["fallen"] or abs(s["x"]) > SETTLE_X:
        return None
    settle = 0.0  # last time the stick or the liquid was still outside its quiet band
    for t, x, th, om, sl in reversed(rows):
        if abs(th) > SETTLE_THETA or abs(sl) > SETTLE_SLOSH:
            settle = t
            break
    peak_x = max(abs(r[1]) for r in rows)
    return settle, peak_x


def gust_score(cfg):
    """(seeds survived, worst peak tilt in degrees across the surviving runs)."""
    windy = copy.deepcopy(cfg)
    windy["wind"]["enabled"] = True
    survived, worst = 0, 0.0
    for seed in GUST_SEEDS:
        windy["wind"]["seed"] = seed
        s, rows = simulate(windy, GUST_SECONDS)
        if not s["fallen"]:
            survived += 1
            worst = max(worst, max(abs(r[2]) for r in rows) * 180 / 3.141592653589793)
    return survived, worst


def main():
    base = load_config()
    base["wind"]["enabled"] = False  # calm air for the settling test
    results = []
    names = list(SEARCH)
    for combo in itertools.product(*SEARCH.values()):
        cfg = copy.deepcopy(base)
        cfg["controller"].update(dict(zip(names, combo)))
        r = evaluate(cfg)
        if r:
            survived, worst = gust_score(cfg)
            results.append(((r[0], r[1], survived, worst), dict(zip(names, combo))))
    results.sort(key=lambda item: (-item[0][2], item[0][0]))
    total = len(list(itertools.product(*SEARCH.values())))
    print(f"{len(results)}/{total} gain sets balance and settle")
    for (settle, peak_x, survived, worst), gains in results[:5]:
        print(f"gusts {survived}/{len(GUST_SEEDS)}  worst tilt {worst:4.1f}°  settle {settle:5.2f}s  "
              f"peak |x| {peak_x:4.2f}m  {gains}")


if __name__ == "__main__":
    main()
