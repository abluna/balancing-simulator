"""Design auto-balance gains. Usage: cd tools && python3 tune.py

A double inverted pendulum is not stabilised by hand-tuned PD gains, so this builds a
state-feedback controller with LQR (stdlib only):

  1. Linearise the simulator's own step function around upright (central differences),
     giving the discrete model x' = A x + B u, with x = [x, θ1, θ2, s, v, ω1, ω2, s'].
  2. For each set of cost weights, solve the discrete Riccati equation for the optimal gains.
  3. Test each gain set in the real (nonlinear, saturating) simulator: it must keep both sticks
     upright through a push and settle in calm air, then it is scored on random wind gusts.

Prints the best sets (most gust seeds survived, then smallest worst-case tilt, then settling
time) with the "controller" block to paste into src/config.json.
Settings below are search ranges; the sim itself reads src/config.json.
"""
import copy
import itertools
import json
import math

from sim import create_state, derive, load_config, simulate, step

STATE = ["x", "theta1", "theta2", "s", "v", "omega1", "omega2", "sd"]
# Search ranges for the LQR cost weights.
SEARCH = {
    "q_pos": [0.1, 1],            # base position and velocity
    "q_angle": [100, 300, 1000],  # both stick angles
    "q_rate": [1, 10],            # both angular velocities
    "r": [0.01, 0.1],             # cost of base acceleration (lower = more aggressive)
}
Q_SLOSH = 0.1                     # liquid offset and its velocity
SECONDS, PUSH_AT = 15.0, 3.0
SETTLE_ANGLE, SETTLE_X, SETTLE_SLOSH = 0.005, 0.1, 0.003
GUST_SEEDS, GUST_SECONDS = range(1, 9), 40.0


# ---- Small dense linear algebra (lists of lists) ------------------------------------------
def matmul(a, b):
    bt = list(zip(*b))
    return [[sum(x * y for x, y in zip(row, col)) for col in bt] for row in a]


def transpose(a):
    return [list(r) for r in zip(*a)]


def add(a, b):
    return [[x + y for x, y in zip(ra, rb)] for ra, rb in zip(a, b)]


def identity(n):
    return [[1.0 if i == j else 0.0 for j in range(n)] for i in range(n)]


def inverse(a):
    """Gauss-Jordan inverse with partial pivoting."""
    n = len(a)
    m = [list(row) + ident for row, ident in zip(a, identity(n))]
    for i in range(n):
        piv = max(range(i, n), key=lambda r: abs(m[r][i]))
        m[i], m[piv] = m[piv], m[i]
        scale = m[i][i]
        m[i] = [x / scale for x in m[i]]
        for r in range(n):
            if r != i and m[r][i] != 0.0:
                f = m[r][i]
                m[r] = [x - f * y for x, y in zip(m[r], m[i])]
    return [row[n:] for row in m]


# ---- Linearisation and LQR ------------------------------------------------------------------
def linearise(cfg, eps=1e-6):
    """Discrete A, B of one simulator step around upright (no wind, no limits, no walls)."""
    c = copy.deepcopy(cfg)
    c["wind"]["enabled"] = False
    c["physics"].update(maxBaseAccel=1e9, maxBaseSpeed=1e9, trackHalfWidth=1e9, uprightAngle=1e9)
    c["tank"]["sloshLimit"] = 1e9
    d = derive(c)
    n = len(STATE)

    def f(x, u):
        s = create_state(c)
        for k, val in zip(STATE, x):
            s[k] = val
        step(s, u, c, d)
        return [s[k] for k in STATE]

    zero = [0.0] * n
    cols = []
    for j in range(n):
        up, dn = list(zero), list(zero)
        up[j] += eps
        dn[j] -= eps
        fu, fd = f(up, 0.0), f(dn, 0.0)
        cols.append([(a - b) / (2 * eps) for a, b in zip(fu, fd)])
    A = transpose(cols)
    fu, fd = f(zero, eps), f(zero, -eps)
    B = [[(a - b) / (2 * eps)] for a, b in zip(fu, fd)]
    return A, B


def dlqr(A, B, q_diag, r):
    """Optimal gains K (u = -K x) for a single input, by the structure-preserving doubling
    algorithm (converges quadratically, unlike plain Riccati iteration)."""
    n = len(A)
    G = [[b0 * b1 / r for b1 in transpose(B)[0]] for b0 in transpose(B)[0]]   # B R^-1 B^T
    H = [[q_diag[i] if i == j else 0.0 for j in range(n)] for i in range(n)]
    Ak = [row[:] for row in A]
    for _ in range(60):
        W = inverse(add(identity(n), matmul(G, H)))
        AW = matmul(Ak, W)
        G_next = add(G, matmul(matmul(AW, G), transpose(Ak)))
        H_next = add(H, matmul(matmul(transpose(Ak), H), matmul(W, Ak)))
        Ak = matmul(AW, Ak)
        delta = max(abs(a - b) for ra, rb in zip(H_next, H) for a, b in zip(ra, rb))
        G, H = G_next, H_next
        if delta < 1e-9 * max(1.0, max(abs(x) for row in H for x in row)):
            break
    P = H
    btp = matmul(transpose(B), P)                       # 1 x n
    denom = r + matmul(btp, B)[0][0]
    return [x / denom for x in matmul(btp, A)[0]]


def controller_from(K):
    """Map LQR gains (u = -K x) to the config's "controller" block (accel = sum of k*state)."""
    k = dict(zip(STATE, (-x for x in K)))
    return {"kX": k["x"], "kV": k["v"], "kTheta1": k["theta1"], "kTheta2": k["theta2"],
            "kOmega1": k["omega1"], "kOmega2": k["omega2"], "kS": k["s"], "kSd": k["sd"]}


# ---- Evaluation in the real simulator -------------------------------------------------------
def stayed_upright(cfg, rows):
    """True if neither stick ever left the upright window (auto-balance never lost control)."""
    lim = cfg["physics"]["uprightAngle"]
    return all(abs(r[2]) < lim and abs(r[3]) < lim for r in rows)


def evaluate(cfg):
    """Settling test in calm air after a push; None if it loses balance or never settles."""
    s, rows = simulate(cfg, SECONDS, push_at=PUSH_AT)
    if not stayed_upright(cfg, rows) or abs(s["x"]) > SETTLE_X:
        return None
    settle = None  # last time the sticks or the liquid were still outside their quiet band
    for t, _, th1, th2, sl in reversed(rows):
        if max(abs(th1), abs(th2)) > SETTLE_ANGLE or abs(sl) > SETTLE_SLOSH:
            settle = t
            break
    if settle is None:
        settle = 0.0
    if settle >= SECONDS - 1.0:   # still moving at the end of the run: not settled
        return None
    return settle, max(abs(r[1]) for r in rows)


def gust_score(cfg):
    """(seeds survived, worst peak tilt in degrees across the surviving runs)."""
    windy = copy.deepcopy(cfg)
    windy["wind"]["enabled"] = True
    survived, worst = 0, 0.0
    for seed in GUST_SEEDS:
        windy["wind"]["seed"] = seed
        s, rows = simulate(windy, GUST_SECONDS)
        if stayed_upright(windy, rows):
            survived += 1
            worst = max(worst, max(max(abs(r[2]), abs(r[3])) for r in rows))
    return survived, math.degrees(worst)


def main():
    base = load_config()
    base["wind"]["enabled"] = False  # calm air for the settling test
    A, B = linearise(base)
    results = []
    combos = list(itertools.product(*SEARCH.values()))
    for q_pos, q_angle, q_rate, r in combos:
        q = [q_pos, q_angle, q_angle, Q_SLOSH, q_pos, q_rate, q_rate, Q_SLOSH]
        cfg = copy.deepcopy(base)
        cfg["controller"] = controller_from(dlqr(A, B, q, r))
        res = evaluate(cfg)
        if res:
            survived, worst = gust_score(cfg)
            results.append(((survived, -worst, -res[0]), res, worst,
                            dict(zip(SEARCH, (q_pos, q_angle, q_rate, r))), cfg["controller"]))
    results.sort(key=lambda item: item[0], reverse=True)
    print(f"{len(results)}/{len(combos)} gain sets balance, survive the push and settle")
    for key, (settle, peak_x), worst, weights, ctrl in results[:5]:
        print(f"gusts {key[0]}/{len(GUST_SEEDS)}  worst tilt {worst:4.1f}°  settle {settle:5.2f}s  "
              f"peak |x| {peak_x:4.2f}m  weights {weights}")
    if results:
        print('\nBest "controller" block for src/config.json:')
        print(json.dumps({k: round(v, 3) for k, v in results[0][4].items()}, indent=2))


if __name__ == "__main__":
    main()
