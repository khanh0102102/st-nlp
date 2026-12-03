import argparse
import signal
import threading
from uuid import UUID, uuid4

from sqlalchemy.orm import Session

from app.core.permissions import TRAINING_MANAGE, has_permission
from app.db.models import TrainingRun, User
from app.infrastructure.database import engine
from app.ml.training_jobs import (
    claim_training_run,
    enqueue_training_run,
    execute_claimed_run,
    worker_loop,
)


def main() -> None:
    parser = argparse.ArgumentParser(description="ST-NLP model training CLI")
    sub = parser.add_subparsers(dest="command", required=True)
    train = sub.add_parser("train", help="Train one model on a frozen dataset")
    train.add_argument("--dataset-id", required=True)
    train.add_argument("--model-family", choices=("NB", "SVM", "CNN_1D", "LSTM"), required=True)
    train.add_argument("--created-by", required=True, help="UUID of an ACTIVE allow-listed RECEIVER or ADMIN")
    train.add_argument("--seed", type=int, default=42)
    train.add_argument("--epochs", type=int, default=15)
    sub.add_parser("worker", help="Run the PostgreSQL-backed training worker")
    args = parser.parse_args()

    if args.command == "worker":
        stop_event = threading.Event()
        signal.signal(signal.SIGTERM, lambda *_args: stop_event.set())
        signal.signal(signal.SIGINT, lambda *_args: stop_event.set())
        try:
            worker_loop(stop_event)
        except KeyboardInterrupt:
            stop_event.set()
        return

    with Session(engine, expire_on_commit=False) as session:
        user = session.get(User, UUID(args.created_by))
        if user is None or not has_permission(user, TRAINING_MANAGE):
            raise SystemExit("--created-by must be an ACTIVE, allow-listed RECEIVER or ADMIN with training.manage.")
        run, _created = enqueue_training_run(
            session, dataset_id=UUID(args.dataset_id), model_family=args.model_family,
            created_by=user.id, idempotency_key=f"cli-{uuid4()}",
            random_seed=args.seed, epochs=args.epochs,
        )
    # One-shot developer command uses the same claim and execution core.
    worker_id = f"cli-{uuid4()}"
    with Session(engine, expire_on_commit=False) as session:
        next_run = claim_training_run(session, worker_id, run_id=run.id)
        if next_run is None:
            raise SystemExit(f"TrainingRun queued but unavailable: {run.id}")
        execute_claimed_run(session, run.id, worker_id)
        completed = session.get(TrainingRun, run.id)
        print(f"TrainingRun={run.id} status={completed.run_status if completed else 'UNKNOWN'}")


if __name__ == "__main__":
    main()
