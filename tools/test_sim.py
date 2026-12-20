import copy
import math
import unittest

from sim import (auto_control, create_state, derive, energy, load_config, simulate, step,
                 weight_position)

CFG = load_config()


def with_cfg(**over):
    cfg = copy.deepcopy(CFG)
    for section, values in over.items():
        cfg[section].update(values)
    return cfg


class SimTests(unittest.TestCase):
    def test_uncontrolled_falls(self):
        s, _ = simulate(CFG, 5, control=lambda s, c: 0.0)
        self.assertTrue(s["fallen"])

    def test_auto_balances(self):
        s, _ = simulate(CFG, 30)
        self.assertFalse(s["fallen"])
        self.assertLess(abs(s["theta"]), 0.01)
        self.assertLess(abs(s["x"]), 0.1)
        self.assertLess(abs(s["s"]), 0.01)

    def test_recovers_from_push(self):
        s, _ = simulate(CFG, 13, push_at=3)
        self.assertFalse(s["fallen"])

    def test_base_right_tips_stick_left(self):
        s, _ = simulate(with_cfg(start={"angle": 0.0}), 0.1, control=lambda s, c: 5.0)
        self.assertLess(s["theta"], 0)

    def test_tank_center_position(self):
        s = create_state(CFG)
        s["theta"] = math.pi / 6
        r = CFG["physics"]["stickLength"] + CFG["tank"]["height"] / 2
        x, y = weight_position(s, CFG)
        self.assertAlmostEqual(x, r * 0.5)
        self.assertAlmostEqual(y, r * math.cos(math.pi / 6))

    def test_derived_model_is_sane(self):
        d = derive(CFG)
        self.assertTrue(0 < d["m1"] < d["m_liquid"])
        self.assertAlmostEqual(d["m1"] + d["m0"] - CFG["tank"]["tankMass"], d["m_liquid"])
        self.assertTrue(1 < d["omega1"] < 30)

    def test_energy_drift_shrinks_with_time_step(self):
        def trial(div):
            cfg = with_cfg(physics={"angularDamping": 0, "dt": CFG["physics"]["dt"] / div},
                           tank={"dampingRatio": 0, "sloshLimit": 10}, start={"angle": 0.1})
            d = derive(cfg)
            s = create_state(cfg)
            s["s"] = 0.03
            e0 = energy(s, cfg, d)
            drift = 0.0
            for _ in range(round(0.7 / cfg["physics"]["dt"])):
                step(s, 0.0, cfg, d)
                drift = max(drift, abs(energy(s, cfg, d) - e0))
            self.assertFalse(s["fallen"])
            return drift

        coarse, fine = trial(1), trial(8)
        self.assertLess(fine, 0.2 * coarse)

    def test_liquid_sloshes_when_base_accelerates(self):
        s, _ = simulate(with_cfg(start={"angle": 0.0}), 0.3,
                        control=lambda s, c: 6.0 if s["t"] < 0.15 else 0.0)
        self.assertGreater(abs(s["s"]), 1e-3)

    def test_no_liquid_means_no_slosh(self):
        cfg = with_cfg(tank={"fill": 0})
        s, _ = simulate(cfg, 1, control=lambda s, c: 0.0)
        self.assertEqual(s["s"], 0.0)

    def test_golden_scenario_matches_js(self):
        cfg = with_cfg(start={"angle": 0.02})
        d = derive(cfg)
        s = create_state(cfg)
        for _ in range(round(0.6 / cfg["physics"]["dt"])):
            step(s, math.sin(6 * s["t"]) * 3, cfg, d)
        want = {"x": 0.3368629991668099, "v": 0.9510955656727061, "theta": -0.30938441046315734,
                "omega": -1.2277079598829665, "s": -0.0031514941516130076,
                "sd": 0.017370105889065332}
        self.assertFalse(s["fallen"])
        for k, v in want.items():
            self.assertAlmostEqual(s[k], v, places=9, msg=k)


if __name__ == "__main__":
    unittest.main()
