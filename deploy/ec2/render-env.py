#!/usr/bin/env python3
"""Generate a systemd EnvironmentFile without logging secrets."""
import json
import os
import pathlib
import sys

allowed = {"NODE_ENV", "PORT", "BIND_ADDRESS", "TRUST_PROXY_LOOPBACK", "CORS_ORIGINS", "PROCESS_DATABASE_NAME", "MANAGEMENT_DATABASE_NAME", "MONGODB_MAX_POOL_SIZE", "AWS_REGION", "PROCESS_S3_BUCKET", "CUSTOMER_DOCUMENT_S3_BUCKET", "LOG_LEVEL"}
config = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8"))
if not isinstance(config, dict) or set(config) != allowed:
    sys.exit("Invalid production configuration keys")
if config.get("NODE_ENV") != "production" or config.get("PORT") != "5001" or config.get("BIND_ADDRESS") != "127.0.0.1" or config.get("TRUST_PROXY_LOOPBACK") != "true":
    sys.exit("Invalid fixed service settings")
for name, value in config.items():
    if not isinstance(value, str) or not value or "REPLACE_WITH_" in value or any(ord(c) < 32 or ord(c) == 127 for c in value):
        sys.exit(f"Missing or invalid configuration: {name}")
for name in ("MONGODB_URI", "JWT_SECRET"):
    value = os.environ.get(name, "")
    if not value or any(ord(c) < 32 or ord(c) == 127 for c in value):
        sys.exit(f"Missing or invalid GitHub secret: {name}")
    config[name] = value
aws_keys = ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY")
aws_values = [os.environ.get(name, "") for name in aws_keys]
if any(aws_values) and not all(aws_values):
    sys.exit("Set both AWS access-key secrets or neither")
for name, value in zip(aws_keys, aws_values):
    if value:
        if any(ord(c) < 32 or ord(c) == 127 for c in value):
            sys.exit(f"Invalid GitHub secret: {name}")
        config[name] = value
if len(config["JWT_SECRET"]) < 32:
    sys.exit("JWT_SECRET must be at least 32 characters")
# systemd EnvironmentFile uses shell-like double-quoted assignments, without expansion.
os.umask(0o077)
with open(sys.argv[2], "w", encoding="utf-8", newline="\n") as output:
    for name, value in config.items():
        escaped = value.replace("\\", "\\\\").replace(chr(34), chr(92) + chr(34))
        output.write(f'{name}="{escaped}"\n')
