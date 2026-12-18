# Authenticated encrypted backup and recovery

## Contents and consistency

`scripts/backup.sh` performs a cold backup: obtains this checkout's maintenance lock, locates exactly one PDS container, verifies the pinned image, stops it with a 60-second graceful timeout, requires a stopped container with exit code zero, and copies **all of `/pds`**. This includes account, sequencer and DID-cache SQLite files and any WAL/SHM files, per-actor repositories and signing/key material, blobs and temporary blob files. No live SQLite files are copied. Do not copy only `account.sqlite` or only the blob directory.

The archive also contains only `.env`, `.env.secrets` and a versioned SHA-256 manifest covering every copied file. Compose definitions are deliberately excluded: recovery always uses deployment definitions from the separately verified matching repository revision. The final age-encrypted archive is signed with the deployment's dedicated ECDSA P-256 origin key. The original container is restarted in a `finally` block even if copying, encryption or signing fails. Failed output removes partial files and returns nonzero. The script never prints credentials, private keys or cleartext state.

Age protects confidentiality for the recovery recipient but does not authenticate who created a ciphertext. Restore therefore requires the adjacent detached `.sig`, a public signing key pinned outside backup storage, and the exact backup ID and monotonic sequence from an independently protected successful-backup record. Signature verification occurs on a private staged copy before age decryption, archive listing or extraction. There is no unsigned compatibility path, and the expected ID/sequence rejects silent replacement with an older genuinely signed archive.

The lock coordinates only scripts from this checkout. Arrange a maintenance window and prevent Risved, systemd restart jobs, other operators and deployments from starting another writer during the snapshot. Monitor the job's exit code and verify the restarted service; forced termination, power loss or a restart failure requires operator recovery. A stopped service is unavailable for writes during the backup.

Plaintext staging is created with mode `0700` under the operating system temporary directory and removed on normal/error completion. Use an encrypted host disk or encrypted scratch filesystem, restrict root/Docker access, and provision enough space for the complete state plus compressed/encrypted output. The host volume, `.env.secrets` and decrypted restore material remain sensitive even though the archive is encrypted. SIGKILL/power loss can leave staging behind; inspect and securely remove stale `idun-pds-backup-*` and `idun-pds-restore-*` directories after confirming no job is running.

## Preparation and schedule

On a trusted recovery machine:

```sh
age-keygen -o idun-pds-recovery.key
age-keygen -y idun-pds-recovery.key
```

Keep the private identity file in protected off-host recovery storage, and test that another authorized operator can recover it. Copy only the public `age1...` recipient into `.env` as `BACKUP_RECIPIENT`. Set `BACKUP_DIRECTORY` to a protected filesystem with sufficient free space. If it is relative it resolves against the repository. Never keep the only recovery identity on the PDS host.

Create a dedicated backup-origin signing key in an existing protected directory. Keep its private half on the PDS host outside `BACKUP_DIRECTORY`, copy the public half into protected recovery custody, and record the printed random `BACKUP_ID` in `.env` and recovery custody:

```sh
install -d -m 700 ./secrets /secure/idun-pds-recovery
bun scripts/recovery.ts generate-signing-key ./secrets/backup-signing-private.pem /secure/idun-pds-recovery/backup-signing-public.pem
```

Set `BACKUP_SIGNING_PRIVATE_KEY=./secrets/backup-signing-private.pem` and the printed `BACKUP_ID` in `.env`. The private signing key is not included in backups. The local mode-0600 `.backup-sequence` is advanced before each attempt; gaps after failed attempts are valid and sequence reuse is not. Keep signing-key recovery material separate from ordinary backup objects.

```sh
./scripts/backup.sh
# Containerized Risved proxy topology:
PDS_COMPOSE_FILES=compose.yaml,compose.risved.yaml ./scripts/backup.sh
./scripts/health-check.sh
```

Enable the supplied backup systemd timer after configuring the operator's PATH and checkout location. Copy each successful `.tar.gz.age` and adjacent `.sig` to protected off-host storage and alert on age over 26 hours or any failed job. Send the logged `BACKUP_ID` and `BACKUP_SEQUENCE` for each success to a tamper-resistant record outside that object-storage channel. A checksum or metadata file supplied only by the backup store is not an independent record. Define retention before enabling deletion; an initial policy can retain daily copies for 14 days and weekly copies for eight weeks. No automatic backup pruning or storage-provider credentials are embedded here. Test recovery monthly and before every PDS update.

## Restore without overwriting production

Retrieve the matching repository revision, pinned image, encrypted archive and its detached signature on an isolated recovery host with Docker, Bun, tar and age. Back up the existing production installation first. Obtain the age identity, pinned signing public key and expected backup ID/sequence from protected recovery custody, not from the archive supplier.

```sh
./scripts/restore.sh /secure/pds-backup.tar.gz.age /secure/idun-pds-recovery.key /recovery-kit/backup-signing-public.pem 0123456789abcdef0123456789abcdef 42 idun-pds-recovered /secure/idun-pds-recovered-config
```

The target config directory must not exist and the named target volume must be empty and not mounted by a running container. The script first verifies the complete encrypted archive with the pinned public key, then requires the signed manifest to match the independently selected ID, sequence, repository image and exact file hashes. It rejects unsafe paths, links, special files, executable Compose files, extra configuration and malformed or unknown secret settings. It copies state into the empty volume, restores ownership to the pinned image's root runtime user and restricts `/pds` to mode `0700`, then reads it back and verifies every file's checksum. Ownership normalization is required because host staging changes numeric ownership and the running container drops DAC override capabilities. It saves only validated `.env` and `.env.secrets` with protected permissions and **does not start a PDS**. It will not overwrite a nonempty volume or an existing config directory. A failed restore can leave an incomplete recovery volume; inspect it and use a different new volume for the next attempt.

Use the restored `.env.secrets` unchanged. In the separately verified matching recovery checkout, copy only the recovered `.env` and `.env.secrets`, set `PDS_VOLUME_NAME=idun-pds-recovered`, and select the trusted checkout's correct Compose topology. Never copy or execute deployment definitions supplied with an archive. Before booting a rehearsal, isolate it from the public network and disable crawlers. Do not let a rehearsal announce the same PLC identities or serve the same canonical hostname as the production writer. An empty-account local rehearsal may use the checkout's `compose.local.yaml`; a real account recovery drill should preserve canonical identity configuration on an isolated host and validate repositories without sending PLC changes.

Before the recovered host creates new backups, restore the origin private key through separate key custody and initialize `.backup-sequence` to the last independently accepted sequence with mode `0600`. Do not reset the sequence to zero or reuse an old backup ID. Backups created by releases before authenticated format version 2 are intentionally rejected; create and independently record a new signed backup before relying on this procedure.

After retiring the old writer and deliberately switching production traffic, start the recovered PDS. Require health, closed registration, admin inventory, consistent repo heads, representative blob downloads and account authentication. Verify DID service endpoints, public DNS and external client access. Only then resume writes and scheduling. Do not start two production copies against divergent recovered state.

Full account migration to a *different* PDS is not this filesystem restore procedure. Follow the [official account migration flow](https://atproto.com/guides/account-migration), including user-controlled PLC updates, repository/blob transfer and session handling.

## Recovery test scope

`bun run test:container` exercises the real pinned PDS in disposable volumes: writes an invite and a blob fixture, restarts it, creates a signed age-encrypted cold backup, rejects missing or invalid signatures, a wrong age key and a mismatched replay sequence, restores into a new volume without archived Compose files, rejects a nonempty restore target, verifies restart after encryption failure, and boots from restored state to verify the database, administrative credential and blob bytes. It also checks every backed-up/restored file by SHA-256, including secrets.

This establishes local recovery mechanics. It does not establish recovery of a live federated account until a production drill covers real repositories, user credentials, signing keys, blobs and external resolution. Record that drill separately in [acceptance.md](acceptance.md).
