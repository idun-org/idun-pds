#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Workshop Europa and contributors
# SPDX-License-Identifier: AGPL-3.0-only

set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
exec bun scripts/admin.ts create-account "$@"
