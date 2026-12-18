# Encrypted backup and recovery

## Contents and consistency

`scripts/backup.sh` performs a cold backup: obtains this checkout's maintenance lock, locates exactly one PDS container, verifies the pinned image, stops it with a 60-second graceful timeout, requires a stopped container with exit code zero, and copies **all of `/pds`**. This includes account, sequencer and DID-cache SQLite files and any WAL/SHM files, per-actor repositories and signing/key material, blobs and temporary blob files. No live SQLite files are copied. Do not copy only `account.sqlite` or only the blob directory.

The archive also contains `.env`, `.env.secrets`, Compose definitions and a versioned SHA-256 manifest covering every copied file. It is encrypted using age to the configured public recipient. The original container is restarted in a `finally` block even if copying/encryption fails. Failed encryption removes partial output and returns nonzero. The script never prints credentials or cleartext state.

The lock coordinates only scripts from this checkout. Arrange a maintenance window and prevent Risved, systemd restart jobs, other operators and deployments from starting another writer during the snapshot. Monitor the job's exit code and verify the restarted service; forced termination, power loss or a restart failure requires operator recovery. A stopped service is unavailable for writes during the backup.

Plaintext staging is created with mode `0700` under the operating system temporary directory and removed on normal/error completion. Use an encrypted host disk or encrypted scratch filesystem, restrict root/Docker access, and provision enough space for the complete state plus compressed/encrypted output. The host volume, `.env.secrets` and decrypted restore material remain sensitive even though the archive is encrypted. SIGKILL/power loss can leave staging behind; inspect and securely remove stale `idun-pds-backup-*` and `idun-pds-restore-*` directories after confirming no job is running.

## Preparation and schedule

On a trusted recovery machine:

```sh
age-keygen -o idun-pds-recovery.key
age-keygen -y idun-pds-recovery.key
```

Keep the private identity file in protected off-host recovery storage, and test that another authorized operator can recover it. Copy only the public `age1...` recipient into `.env` as `BACKUP_RECIPIENT`. Set `BACKUP_DIRECTORY` to a protected filesystem with sufficient free space. If it is relative it resolves against the repository. Never keep the only recovery identity on the PDS host.

```sh
./scripts/backup.sh
# Containerized Risved proxy topology:
PDS_COMPOSE_FILES=compose.yaml,compose.risved.yaml ./scripts/backup.sh
./scripts/health-check.sh
```

Enable the supplied backup systemd timer after configuring the operator's PATH and checkout location. Copy successful `.tar.gz.age` files to protected off-host storage, check transport checksums, and alert on age over 26 hours or any failed job. Define retention before enabling deletion; an initial policy can retain daily copies for 14 days and weekly copies for eight weeks. No automatic backup pruning or storage-provider credentials are embedded here. Test recovery monthly and before every PDS update.

## Restore without overwriting production

Retrieve the matching repository revision, pinned image and encrypted archive on an isolated recovery host with Docker, Bun, tar and age. Back up the existing production installation first. Decrypting and verifying requires the protected age identity.

```sh
./scripts/restore.sh /secure/pds-backup.tar.gz.age /secure/idun-pds-recovery.key idun-pds-recovered /secure/idun-pds-recovered-config
```

The target config directory must not exist and the named target volume must be empty and not mounted by a running container. The script rejects unsafe paths, symlinks and special archive files before extraction, validates the manifest and pinned image, copies state into the empty volume, restores ownership to the pinned image's root runtime user and restricts `/pds` to mode `0700`, then reads it back and verifies every file's checksum. Ownership normalization is required because host staging changes numeric ownership and the running container drops DAC override capabilities. It saves the archived configuration with protected permissions and **does not start a PDS**. It will not overwrite a nonempty volume or an existing config directory. A failed restore can leave an incomplete recovery volume; inspect it and use a different new volume for the next attempt.

Restore decrypts through a bounded stream, inspects tar headers without buffering a listing, and checks temporary-filesystem bytes and inodes before extraction. Defaults accept at most 8 GiB of ciphertext, 64 GiB expanded, 32 GiB per file, 100,000 entries, 4,096 bytes per path, 16 MiB of archive metadata or manifest data, and one hour for the complete restore. Staging also retains at least 1 GiB and 1,024 inodes beyond the calculated payload and verification copies. The same limits are enforced again while hashing extracted files.

Measure a trusted backup before recovery. If it legitimately exceeds a default, set the corresponding `PDS_RESTORE_MAX_CIPHERTEXT_BYTES`, `PDS_RESTORE_MAX_EXPANDED_BYTES`, `PDS_RESTORE_MAX_FILE_BYTES`, `PDS_RESTORE_MAX_ENTRIES`, `PDS_RESTORE_MAX_PATH_BYTES`, `PDS_RESTORE_MAX_METADATA_BYTES`, `PDS_RESTORE_MAX_MANIFEST_BYTES`, `PDS_RESTORE_TIMEOUT_MS`, `PDS_RESTORE_MIN_FREE_BYTES`, or `PDS_RESTORE_MIN_FREE_INODES` environment variable to a positive integer sized for the isolated recovery host. Keep limits below enforced filesystem/container quotas and leave capacity for other host services; raising them is a deliberate expansion of the restore resource budget.

Use the restored `.env.secrets` unchanged. In a separate recovery checkout copy the recovered configuration, set `PDS_VOLUME_NAME=idun-pds-recovered`, and select the correct Compose topology. Before booting a rehearsal, isolate it from the public network and disable crawlers. Do not let a rehearsal announce the same PLC identities or serve the same canonical hostname as the production writer. An empty-account local rehearsal may use `compose.local.yaml`; a real account recovery drill should preserve canonical identity configuration on an isolated host and validate repositories without sending PLC changes.

After retiring the old writer and deliberately switching production traffic, start the recovered PDS. Require health, closed registration, admin inventory, consistent repo heads, representative blob downloads and account authentication. Verify DID service endpoints, public DNS and external client access. Only then resume writes and scheduling. Do not start two production copies against divergent recovered state.

Full account migration to a *different* PDS is not this filesystem restore procedure. Follow the [official account migration flow](https://atproto.com/guides/account-migration), including user-controlled PLC updates, repository/blob transfer and session handling.

## Recovery test scope

`bun run test:container` exercises the real pinned PDS in disposable volumes: writes an invite and a blob fixture, restarts it, creates an age-encrypted cold backup, rejects a wrong key, restores into a new volume, rejects a nonempty restore target, verifies restart after encryption failure, and boots from restored state to verify the database, administrative credential and blob bytes. It also checks every backed-up/restored file by SHA-256, including secrets.

This establishes local recovery mechanics. It does not establish recovery of a live federated account until a production drill covers real repositories, user credentials, signing keys, blobs and external resolution. Record that drill separately in [acceptance.md](acceptance.md).
