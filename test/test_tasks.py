import tempfile
import unittest
from pathlib import Path

import accounts
import board
from common import Problem


class TaskTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "accounts.sqlite"
        self.db = accounts.connect(self.path)
        self.addCleanup(self.db.close)
        board.initialize(self.db)
        self.db.execute("ALTER TABLE tasks DROP COLUMN position")
        self.first = self.create("First", "2027-01-01")
        self.second = self.create("Second", "2027-02-01")
        self.third = self.create("Third", "")
        board.initialize(self.db)

    def create(self, title, due):
        return board.save_task(self.db, "first", dict(action="create", title=title, due=due, assignee="both"))["id"]

    def test_move_preserves_other_tasks_and_survives_restart(self):
        self.assertEqual([t["id"] for t in board.tasks(self.db, "first")], [self.first, self.second, self.third])
        board.save_task(self.db, "first", dict(action="move", id=self.third, revision=1, done=False, before=self.first))
        self.db.close()
        db = accounts.connect(self.path)
        self.addCleanup(db.close)
        board.initialize(db)
        tasks = board.tasks(db, "second")
        self.assertEqual([t["id"] for t in tasks], [self.third, self.first, self.second])
        self.assertEqual([t["revision"] for t in tasks], [2, 1, 1])
        self.assertEqual(tasks[1]["due"], "2027-01-01")

    def test_conflict_rolls_back_status_and_order(self):
        move = dict(action="move", id=self.second, revision=1, done=True, before=None)
        board.save_task(self.db, "second", move)
        original = board.tasks(self.db, "first")
        for change in (dict(move, done=False), dict(move, id=self.first, before=self.third)):
            with self.assertRaises(Problem) as error:
                board.save_task(self.db, "first", change)
            self.assertEqual(error.exception.status, 409)
            self.assertEqual(board.tasks(self.db, "first"), original)
