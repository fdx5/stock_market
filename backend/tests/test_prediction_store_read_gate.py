import sqlite3
import threading
import time

from app.services import prediction_store


def _memory_db():
    conn = sqlite3.connect(":memory:", check_same_thread=False)
    conn.execute(prediction_store._SCHEMA)
    conn.execute(prediction_store._NIGHT_SCHEMA)
    prediction_store._migrate(conn)
    return conn


def test_page_reads_do_not_wait_behind_a_long_write(monkeypatch):
    """A batch write holding the writer's lock for longer than the gate's bound used to
    turn every page read into `503 prediction_store: busy for over 4.0s`."""
    monkeypatch.setattr(prediction_store, "_new_ready_connection", _memory_db)
    monkeypatch.setattr(prediction_store, "_conns", {})

    writing = threading.Event()
    release = threading.Event()

    def slow_write(conn):
        writing.set()
        release.wait(10)

    writer = threading.Thread(target=prediction_store._with_connection, args=(slow_write,))
    writer.start()
    try:
        assert writing.wait(5)
        started = time.monotonic()
        assert prediction_store.list_predict_dates(5) == []
        assert prediction_store.session_scoreboard(5) == []
        assert prediction_store.grading_matrix(None)["dates"] == []
        assert time.monotonic() - started < 1.0
    finally:
        release.set()
        writer.join(5)


def test_cold_page_reads_run_side_by_side(monkeypatch):
    """A cold page asks for several things at once; one slow read must not push the
    rest past the gate's bound."""
    monkeypatch.setattr(prediction_store, "_new_ready_connection", _memory_db)
    monkeypatch.setattr(prediction_store, "_conns", {})
    monkeypatch.setattr(prediction_store, "_READ_WAIT_SECONDS", 0.5)

    reading = threading.Event()
    release = threading.Event()

    def slow_read(conn):
        reading.set()
        release.wait(10)

    slow = threading.Thread(target=prediction_store._with_read_connection, args=(slow_read,))
    slow.start()
    try:
        assert reading.wait(5)
        assert prediction_store.list_predict_dates(5) == []
        assert prediction_store.session_scoreboard(5) == []
    finally:
        release.set()
        slow.join(5)
