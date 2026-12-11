#!/usr/bin/env python3
"""
folders-to-csv.py — Convert folder names into an Aimbroidery customer import CSV.

Usage:
    python folders-to-csv.py "C:\\Users\\you\\Documents\\Customer Folders"
    python folders-to-csv.py /path/to/dump -o my_customers.csv
"""

import argparse
import csv
import os
import sys


HEADERS = ["name", "company", "email", "phone", "address", "notes"]


def main():
    parser = argparse.ArgumentParser(
        description="Read subfolder names from a directory and write an Aimbroidery-compatible customer CSV."
    )
    parser.add_argument(
        "directory",
        nargs="+",
        help="Path to the folder containing customer subfolders (quotes optional)",
    )
    parser.add_argument(
        "-o", "--output",
        default="customers.csv",
        help="Output CSV file path (default: customers.csv)",
    )
    args = parser.parse_args()

    src = os.path.abspath(" ".join(args.directory))
    if not os.path.isdir(src):
        print(f"Error: '{src}' is not a valid directory.", file=sys.stderr)
        sys.exit(1)

    names = sorted(
        entry
        for entry in os.listdir(src)
        if os.path.isdir(os.path.join(src, entry)) and not entry.startswith(".")
    )

    if not names:
        print(f"No subfolders found in '{src}'.")
        sys.exit(0)

    with open(args.output, "w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(HEADERS)
        for name in names:
            writer.writerow([name, "", "", "", "", ""])

    print(f"Exported {len(names)} customers to {args.output}")


if __name__ == "__main__":
    main()
