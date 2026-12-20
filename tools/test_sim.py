import math
import unittest

from sim import auto_control, create_state, load_config, simulate, step, weight_position

CFG = load_config()


class SimTests(unittest.TestCase):
    def test_uncontrolled_falls(self):
        s, _ = simulate(CFG, 5, control=lambda s, c: 0.0)
        self.assertTrue(s["fallen"])

    def test_auto_balances(self):
        s, _ = simulate(CFG, 30)
        self.assertFalse(s["fallen"])
        self.assertLess(abs(s["theta"]), 0.01)
        self.assertLess(abs(s["x"]), 0.1)

    def test_recovers_from_push(self):
        s, _ = simulate(CFG, 13, push_at=3)
        self.assertFalse(s["fallen"])

    def test_base_right_tips_stick_left(self):
        cfg = {**CFG, "start": {"angle": 0.0}}
        s, _ = simulate(cfg, 0.1, control=lambda s, c: 5.0)
        self.assertLess(s["theta"], 0)

    def test_weight_position(self):
        s = create_state(CFG)
        s["theta"] = math.pi / 6
        x, y = weight_position(s, CFG)
        self.assertAlmostEqual(x, 0.5)
        self.assertAlmostEqual(y, math.cos(math.pi / 6))


if __name__ == "__main__":
    unittest.main()
