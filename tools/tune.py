"""Grid-search controller gains. Usage: python3 tools/tune.py

A gain set passes if the stick survives a push and the base settles near
center. Settling requires both the stick angle and the liquid slosh to be
quiet. Prints the best sets (smallest settling time, then least track use).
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


def main():
    base = load_config()
    results = []
    names = list(SEARCH)
    for combo in itertools.product(*SEARCH.values()):
        cfg = copy.deepcopy(base)
        cfg["controller"].update(dict(zip(names, combo)))
        r = evaluate(cfg)
        if r:
            results.append((r, dict(zip(names, combo))))
    results.sort(key=lambda item: item[0])
    total = len(list(itertools.product(*SEARCH.values())))
    print(f"{len(results)}/{total} gain sets balance and settle")
    for (settle, peak_x), gains in results[:5]:
        print(f"settle {settle:5.2f}s  peak |x| {peak_x:4.2f}m  {gains}")


if __name__ == "__main__":
    main()
