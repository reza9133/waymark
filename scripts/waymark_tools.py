"""Client-side helpers for Waymark: content hashes and sealed claims.

Nothing here touches the network. A hunter uses it to hash a report, to seal a claim and to
keep the salt that is needed at reveal time.

    python scripts/waymark_tools.py hash report.md
    python scripts/waymark_tools.py seal --sponsor 0x... --bounty errata-01 \\
        --hunter 0x... --report report.md

``seal`` prints the commitment to pass to ``file_claim`` and the report hash and salt that
``reveal_claim`` needs later. Keep the salt private until you reveal.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import secrets
import sys
from pathlib import Path

COMMITMENT_DOMAIN = "waymark-claim-v1"
_HEX_ADDRESS = re.compile(r"0x[0-9a-fA-F]{40}")
_HASH = re.compile(r"0x[0-9a-f]{64}")
_SALT = re.compile(r"[A-Za-z0-9_.~-]{16,64}")
_BOUNTY_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}")


def sha256_hex(data: bytes) -> str:
    """The ``0x``-prefixed SHA-256 the contract expects for a brief or a report."""
    return "0x" + hashlib.sha256(data).hexdigest()


def bounty_key(sponsor: str, bounty_id: str) -> str:
    if not _HEX_ADDRESS.fullmatch(sponsor):
        raise ValueError("sponsor must be a 0x-prefixed 20-byte hex address")
    if not _BOUNTY_ID.fullmatch(bounty_id):
        raise ValueError("invalid bounty id")
    return sponsor.lower() + ":" + bounty_id


def new_salt() -> str:
    """A fresh 160-bit salt (40 hex characters)."""
    return secrets.token_hex(20)


def commitment(sponsor: str, bounty_id: str, hunter: str, report_hash: str, salt: str) -> str:
    """Mirror of the contract's length-prefixed SHA-256 commitment."""
    if not _HEX_ADDRESS.fullmatch(hunter):
        raise ValueError("hunter must be a 0x-prefixed 20-byte hex address")
    if not _HASH.fullmatch(report_hash):
        raise ValueError("report hash must be 0x followed by 64 lowercase hex characters")
    if not _SALT.fullmatch(salt):
        raise ValueError("salt must be 16 to 64 characters from A-Za-z0-9_.~-")
    fields = [COMMITMENT_DOMAIN, bounty_key(sponsor, bounty_id), hunter.lower(), report_hash, salt]
    data = b""
    for field in fields:
        encoded = field.encode("utf-8")
        data += len(encoded).to_bytes(4, "big") + encoded
    return sha256_hex(data)


def _main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    hashing = sub.add_parser("hash", help="print the SHA-256 of a file")
    hashing.add_argument("file", type=Path)
    sealing = sub.add_parser("seal", help="seal a claim for a report file")
    sealing.add_argument("--sponsor", required=True)
    sealing.add_argument("--bounty", required=True)
    sealing.add_argument("--hunter", required=True)
    sealing.add_argument("--report", required=True, type=Path)
    sealing.add_argument("--salt", default=None, help="reuse a salt (default: a fresh random one)")
    args = parser.parse_args(argv)

    if args.command == "hash":
        print(sha256_hex(args.file.read_bytes()))
        return 0
    report_hash = sha256_hex(args.report.read_bytes())
    salt = args.salt or new_salt()
    print(json.dumps({
        "commitment": commitment(args.sponsor, args.bounty, args.hunter, report_hash, salt),
        "report_hash": report_hash,
        "salt": salt,
    }, indent=2))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(_main())
    except (ValueError, OSError) as error:
        print(f"error: {error}", file=sys.stderr)
        sys.exit(2)
