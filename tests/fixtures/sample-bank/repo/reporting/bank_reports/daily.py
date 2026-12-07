import csv
from .models import DailyTotal


def totals_by_tier(rows):
    out = {}
    for row in rows:
        out[row["tier"]] = out.get(row["tier"], 0) + float(row["amount"])
    return [DailyTotal(tier, amount) for tier, amount in out.items()]


def main(path):
    with open(path) as f:
        return totals_by_tier(csv.DictReader(f))
