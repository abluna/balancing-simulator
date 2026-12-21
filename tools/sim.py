"""Python port of src/sim.js (stdlib only). Reads the shared src/config.json.

Keep this in step with src/sim.js; both test suites check the same golden scenario.
"""
import json
import math
from pathlib import Path

CONFIG_PATH = Path(__file__).resolve().parent.parent / "src" / "config.json"


def load_config():
    return json.loads(CONFIG_PATH.read_text())


def clamp(v, lo, hi):
    return min(hi, max(lo, v))


def derive(cfg):
    """Derived tank/liquid constants (recomputed on each call; cheap enough, cached by caller)."""
    g = cfg["physics"]["gravity"]
    L1, L2 = cfg["physics"]["lowerLength"], cfg["physics"]["upperLength"]
    t = cfg["tank"]
    w, H = t["width"], t["height"]
    hl = t["fill"] * H
    m_liquid = t["liquidDensity"] * w * hl * t["depth"]
    k = math.pi * hl / w
    ratio = min(1.0, (8 / math.pi ** 3) * (w / hl) * math.tanh(k)) if hl > 0 else 0.0
    m1 = m_liquid * ratio
    m_rigid_liquid = m_liquid - m1
    omega1 = math.sqrt((math.pi * g / w) * math.tanh(k))
    m0 = t["tankMass"] + m_rigid_liquid
    y_rigid = (t["tankMass"] * H / 2 + m_rigid_liquid * hl / 2) / m0 if m0 > 0 else 0.0
    I0 = t["tankMass"] * (w * w + H * H) / 12 + m_rigid_liquid * (w * w + hl * hl) / 12
    L0 = L2 + y_rigid
    u = L2 + hl / 2
    mj = cfg["physics"]["jointMass"]
    damp = cfg["physics"]["angularDamping"]
    return {
        "hl": hl, "m_liquid": m_liquid, "m0": m0, "m1": m1, "mj": mj, "ratio": ratio,
        "omega1": omega1, "I0": I0, "L0": L0, "u": u, "L1": L1, "L2": L2,
        "m_cart": cfg["physics"]["baseMass"], "m_load": mj + m0 + m1,
        "ks": m1 * omega1 ** 2,
        "cs": 2 * t["dampingRatio"] * m1 * omega1,
        "s_max": t["sloshLimit"] * w,
        "c1": damp * (mj + m0 + m1) * L1 * L1,
        "c2": damp * (m0 * L0 * L0 + I0 + m1 * u * u),
        "r_wind": L2 + H / 2,
        "wind_area": H * t["depth"],
    }


# ---- Wind: identical seeded generator (mulberry32) and gust schedule as src/sim.js ----
_M32 = 0xFFFFFFFF


def _imul(a, b):
    return (a * b) & _M32


def next_random(w):
    w["rng"] = (w["rng"] + 0x6D2B79F5) & _M32
    a = w["rng"]
    t = _imul(a ^ (a >> 15), 1 | a)
    t = ((t + _imul(t ^ (t >> 7), 61 | t)) & _M32) ^ t
    return ((t ^ (t >> 14)) & _M32) / 4294967296


def _between(w, lo, hi):
    return lo + next_random(w) * (hi - lo)


def create_wind(cfg, seed):
    w = {"enabled": cfg["wind"]["enabled"], "rng": seed & _M32,
         "speed": 0.0, "gust": None, "next": 0.0}
    w["next"] = _between(w, cfg["wind"]["gapMin"], cfg["wind"]["gapMax"])
    return w


def trigger_gust(s, cfg, direction=None):
    """Start a gust now. direction: +1 (blowing right), -1 (left) or None for random."""
    w, c = s["wind"], cfg["wind"]
    random_dir = -1 if next_random(w) < 0.5 else 1  # always draw, keeps the sequence stable
    peak = _between(w, c["peakMin"], c["peakMax"])
    dur = _between(w, c["durMin"], c["durMax"])
    w["gust"] = {"start": s["t"], "dur": dur, "peak": peak, "dir": direction or random_dir}


def set_wind_enabled(s, cfg, on):
    w = s["wind"]
    w["enabled"] = on
    if not on:
        w["gust"], w["speed"] = None, 0.0
    elif w["next"] < s["t"]:
        w["next"] = s["t"] + _between(w, cfg["wind"]["gapMin"], cfg["wind"]["gapMax"])


def update_wind(s, cfg):
    w = s["wind"]
    if not w["enabled"]:
        w["speed"] = 0.0
        return
    if w["gust"] is None and s["t"] >= w["next"]:
        trigger_gust(s, cfg)
    g = w["gust"]
    if g is not None:
        tau = s["t"] - g["start"]
        if tau >= g["dur"]:
            w["gust"], w["speed"] = None, 0.0
            w["next"] = s["t"] + _between(w, cfg["wind"]["gapMin"], cfg["wind"]["gapMax"])
        else:
            w["speed"] = g["dir"] * g["peak"] * math.sin(math.pi * tau / g["dur"]) ** 2
    else:
        w["speed"] = 0.0


def wind_force(speed, cfg, d=None):
    d = d or derive(cfg)
    return 0.5 * cfg["wind"]["airDensity"] * cfg["wind"]["dragCoeff"] * d["wind_area"] * speed * abs(speed)


def create_state(cfg, wind_seed=None):
    return {"t": 0.0, "x": 0.0, "v": 0.0,
            "theta1": cfg["start"]["angle1"], "theta2": cfg["start"]["angle2"],
            "omega1": 0.0, "omega2": 0.0, "s": 0.0, "sd": 0.0, "balancedTime": 0.0, "baseForce": 0.0,
            "wind": create_wind(cfg, cfg["wind"]["seed"] if wind_seed is None else wind_seed)}


def wrap_angle(a):
    """Wrap an angle to (-pi, pi]; the sticks can swing all the way around."""
    two_pi = 2 * math.pi
    r = a - two_pi * round(a / two_pi)
    return math.pi if r == -math.pi else r


def is_upright(s, cfg):
    """Both sticks within physics.uprightAngle of vertical (where auto-balance acts)."""
    lim = cfg["physics"]["uprightAngle"]
    return abs(wrap_angle(s["theta1"])) < lim and abs(wrap_angle(s["theta2"])) < lim


def joint_position(s, cfg):
    L1 = cfg["physics"]["lowerLength"]
    return s["x"] + L1 * math.sin(s["theta1"]), L1 * math.cos(s["theta1"])


def weight_position(s, cfg):
    jx, jy = joint_position(s, cfg)
    r = cfg["physics"]["upperLength"] + cfg["tank"]["height"] / 2
    return jx + r * math.sin(s["theta2"]), jy + r * math.cos(s["theta2"])


def auto_control(s, cfg):
    """Linear state feedback; does nothing until both sticks are within the upright window."""
    if not is_upright(s, cfg):
        return 0.0
    k = cfg["controller"]
    return (k["kX"] * s["x"] + k["kV"] * s["v"]
            + k["kTheta1"] * wrap_angle(s["theta1"]) + k["kTheta2"] * wrap_angle(s["theta2"])
            + k["kOmega1"] * s["omega1"] + k["kOmega2"] * s["omega2"]
            + k["kS"] * s["s"] + k["kSd"] * s["sd"])


def _bodies(s, d):
    """The three loads (joint, rigid tank, sloshing water): (mass, jx, jy, ax, ay) with Jacobian
    rows over q = [x, th1, th2, s] (x = the cart) and the J-dot*q-dot acceleration terms."""
    th1, th2, w1, w2, sl, sd = s["theta1"], s["theta2"], s["omega1"], s["omega2"], s["s"], s["sd"]
    c1, s1, c2, s2 = math.cos(th1), math.sin(th1), math.cos(th2), math.sin(th2)
    L1, L0, u = d["L1"], d["L0"], d["u"]
    return [
        (d["mj"], [1.0, L1 * c1, 0.0, 0.0], [0.0, -L1 * s1, 0.0, 0.0],
         -L1 * s1 * w1 * w1, -L1 * c1 * w1 * w1),
        (d["m0"], [1.0, L1 * c1, L0 * c2, 0.0], [0.0, -L1 * s1, -L0 * s2, 0.0],
         -L1 * s1 * w1 * w1 - L0 * s2 * w2 * w2, -L1 * c1 * w1 * w1 - L0 * c2 * w2 * w2),
        (d["m1"], [1.0, L1 * c1, u * c2 - sl * s2, c2], [0.0, -L1 * s1, -u * s2 - sl * c2, -s2],
         -L1 * s1 * w1 * w1 - u * s2 * w2 * w2 - 2 * sd * s2 * w2 - sl * c2 * w2 * w2,
         -L1 * c1 * w1 * w1 - u * c2 * w2 * w2 - 2 * sd * c2 * w2 + sl * s2 * w2 * w2),
    ]


def energy(s, cfg, d=None):
    """Total mechanical energy of cart + sticks + tank + slosh (J)."""
    d = d or derive(cfg)
    g = cfg["physics"]["gravity"]
    th1, th2, w2, sl, v = s["theta1"], s["theta2"], s["omega2"], s["s"], s["v"]
    qd = [v, s["omega1"], s["omega2"], s["sd"]]
    T = 0.5 * d["m_cart"] * v * v + 0.5 * d["I0"] * w2 * w2
    for m, jx, jy, _, _ in _bodies(s, d):
        vx = sum(jx[i] * qd[i] for i in range(4))
        vy = sum(jy[i] * qd[i] for i in range(4))
        T += 0.5 * m * (vx * vx + vy * vy)
    c1, c2, s2 = math.cos(th1), math.cos(th2), math.sin(th2)
    V = (g * ((d["mj"] + d["m0"] + d["m1"]) * d["L1"] * c1 + d["m0"] * d["L0"] * c2
              + d["m1"] * (d["u"] * c2 - sl * s2)) + 0.5 * d["ks"] * sl * sl)
    return T + V


def _solve(A, b, n):
    """Solve A x = b by Gaussian elimination with partial pivoting (A, b are modified)."""
    for i in range(n):
        piv = max(range(i, n), key=lambda r: abs(A[r][i]))
        A[i], A[piv] = A[piv], A[i]
        b[i], b[piv] = b[piv], b[i]
        for r in range(i + 1, n):
            f = A[r][i] / A[i][i]
            for c in range(i, n):
                A[r][c] -= f * A[i][c]
            b[r] -= f * b[i]
    x = [0.0] * n
    for i in range(n - 1, -1, -1):
        total = b[i] - sum(A[i][c] * x[c] for c in range(i + 1, n))
        x[i] = total / A[i][i]
    return x


def _cart_force_on_load(s, d, acc, wind_n):
    """Horizontal force (N) the cart exerts on the load, + = right. Only the three loads carry
    momentum (sticks are massless) and the only other horizontal force on them is the wind."""
    total = 0.0
    for m, jx, _, ax, _ in _bodies(s, d):
        total += m * (sum(jx[i] * acc[i] for i in range(4)) + ax)
    return total - wind_n


def _accelerations(s, d, p, motor_n, wind_n, pin_slosh, cart_accel):
    """[x'', th1'', th2'', s''] given the motor force on the cart and the wind force on the tank.
    pin_slosh: the slosh coordinate is held fixed (sd = 0), e.g. against a tank wall.
    cart_accel: if a number, the cart's acceleration is prescribed (it is held at its speed limit
    or against an end stop) and only the sticks and slosh are solved; None = the cart is free."""
    g = p["gravity"]
    th1, th2, w1, w2, sl, v = s["theta1"], s["theta2"], s["omega1"], s["omega2"], s["s"], s["v"]
    sd = 0.0 if pin_slosh else s["sd"]
    c1, s1, c2, s2 = math.cos(th1), math.sin(th1), math.cos(th2), math.sin(th2)
    cart_free = cart_accel is None
    slosh_free = not pin_slosh and d["m1"] > 1e-9
    free = ([0] if cart_free else []) + [1, 2] + ([3] if slosh_free else [])

    Q = [motor_n + wind_n - p["baseFriction"] * v,
         g * (d["mj"] + d["m0"] + d["m1"]) * d["L1"] * s1 - d["c1"] * w1 + d["c2"] * (w2 - w1) + wind_n * d["L1"] * c1,
         g * (d["m0"] * d["L0"] * s2 + d["m1"] * (d["u"] * s2 + sl * c2)) - d["c2"] * (w2 - w1) + wind_n * d["r_wind"] * c2,
         g * d["m1"] * s2 - d["ks"] * sl - d["cs"] * sd]
    M = [[d["m_cart"], 0.0, 0.0, 0.0], [0.0] * 4, [0.0, 0.0, d["I0"], 0.0], [0.0] * 4]
    rhs = list(Q)
    for m, jx, jy, ax, ay in _bodies({**s, "sd": sd}, d):
        if m == 0:
            continue
        for i in range(4):
            for j in range(4):
                M[i][j] += m * (jx[i] * jx[j] + jy[i] * jy[j])
            rhs[i] -= m * (jx[i] * ax + jy[i] * ay)
    if not cart_free:
        for i in range(1, 4):
            rhs[i] -= M[i][0] * cart_accel
    sol = _solve([[M[i][j] for j in free] for i in free], [rhs[i] for i in free], len(free))
    out = [0.0 if cart_free else cart_accel, 0.0, 0.0, 0.0]
    for k, i in enumerate(free):
        out[i] = sol[k]
    return out


def step(s, accel_cmd, cfg, d=None):
    """Advance one fixed step. The motor pushes the cart with (cart + load) * commanded
    acceleration; the load (swinging sticks, sloshing water) pushes back, so the cart's real
    acceleration differs from the command."""
    d = d or derive(cfg)
    p = cfg["physics"]
    dt = p["dt"]
    a = clamp(accel_cmd, -p["maxBaseAccel"], p["maxBaseAccel"])
    motor_n = (d["m_cart"] + d["m_load"]) * a

    update_wind(s, cfg)
    wind_n = wind_force(s["wind"]["speed"], cfg, d)

    # The cart is held at its speed limit or against an end stop when the motor and the load would
    # carry it past: then its acceleration is whatever keeps it there (the load feels that, and an
    # end stop at speed gives the load a real jolt).
    acc = _accelerations(s, d, p, motor_n, wind_n, False, None)
    v_free = s["v"] + acc[0] * dt
    cart_accel = None
    if abs(v_free) > p["maxBaseSpeed"]:
        cart_accel = (math.copysign(1.0, v_free) * p["maxBaseSpeed"] - s["v"]) / dt
    v_next = clamp(v_free, -p["maxBaseSpeed"], p["maxBaseSpeed"])
    if abs(s["x"] + v_next * dt) > p["trackHalfWidth"]:
        cart_accel = -s["v"] / dt
    if cart_accel is not None:
        acc = _accelerations(s, d, p, motor_n, wind_n, False, cart_accel)

    # Slosh mass pinned against a tank wall and still being pushed into it: the wall holds it, so
    # solve with s fixed (otherwise the sticks feel an outward slosh the wall then cancels, which
    # creates energy).
    sdd = acc[3]
    if d["m1"] > 1e-9 and abs(s["s"]) >= d["s_max"] and math.copysign(1.0, s["s"]) * sdd > 0:
        s["sd"] = 0.0
        acc = _accelerations(s, d, p, motor_n, wind_n, True, cart_accel)
        sdd = 0.0
    if d["m1"] <= 1e-9:
        sdd = 0.0
    s["baseForce"] = _cart_force_on_load(s, d, [acc[0], acc[1], acc[2], sdd], wind_n)

    # Cart: integrate, then keep it on the track.
    s["v"] = clamp(s["v"] + acc[0] * dt, -p["maxBaseSpeed"], p["maxBaseSpeed"])
    s["x"] += s["v"] * dt
    if abs(s["x"]) > p["trackHalfWidth"]:
        s["x"] = clamp(s["x"], -p["trackHalfWidth"], p["trackHalfWidth"])
        s["v"] = 0.0

    s["omega1"] += acc[1] * dt
    s["omega2"] += acc[2] * dt
    s["theta1"] += s["omega1"] * dt
    s["theta2"] += s["omega2"] * dt
    s["sd"] += sdd * dt
    s["s"] += s["sd"] * dt
    if abs(s["s"]) > d["s_max"]:
        sign = math.copysign(1.0, s["s"])
        s["s"] = sign * d["s_max"]
        if s["sd"] * sign > 0:
            s["sd"] = -cfg["tank"]["wallRestitution"] * s["sd"]

    s["t"] += dt
    s["balancedTime"] = s["balancedTime"] + dt if is_upright(s, cfg) else 0.0
    return s


def push(s, delta_omega):
    s["omega2"] += delta_omega


def simulate(cfg, seconds, control=auto_control, push_at=None):
    """Run a scenario; returns (final_state, rows) with rows of (t, x, theta1, theta2, s)."""
    d = derive(cfg)
    s = create_state(cfg)
    rows = []
    n = round(seconds / cfg["physics"]["dt"])
    push_step = None if push_at is None else round(push_at / cfg["physics"]["dt"])
    for i in range(n):
        if i == push_step:
            push(s, cfg["disturbance"]["pushOmega"])
        step(s, control(s, cfg), cfg, d)
        rows.append((s["t"], s["x"], s["theta1"], s["theta2"], s["s"]))
    return s, rows
