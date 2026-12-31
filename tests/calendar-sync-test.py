import importlib.util
import pathlib
import unittest

spec = importlib.util.spec_from_file_location("sync_calendar", pathlib.Path(__file__).resolve().parents[1] / "integration" / "sync-calendar.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class SharedCalendarTest(unittest.TestCase):
    def test_public_and_manual(self):
        manual = [{"id":"break","title":"Winter break","enabled":True,"starts_at":"2026-12-21T19:00:00-05:00","ends_at":"2027-01-03T21:00:00-05:00"},{"id":"ignored","enabled":False}]
        discord = {"events":[{"id":"discord-123456789012345678","title":"JT Training","starts_at":"2026-12-31T16:00:00Z","link":"https://discord.com/events/123/456"}]}
        result = module.normalize(manual,discord)
        self.assertEqual([e["id"] for e in result],["manual-break","discord-123456789012345678"])
        self.assertEqual(result[0]["ends_at"],"2027-01-03T21:00:00-05:00")
        with self.assertRaises(ValueError): module.normalize(manual, {})
        with self.assertRaises(ValueError): module.normalize(manual+manual,discord)
        with self.assertRaises(ValueError): module.normalize([dict(manual[0],link="javascript:alert(1)")],discord)

if __name__ == "__main__":
    unittest.main()
