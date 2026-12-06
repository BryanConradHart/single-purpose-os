# Decisions

The reasoning behind choices in [SPEC.md](SPEC.md). When editing the spec, do not violate these decisions; when a spec change conflicts with one, ask the user whether to change the spec or the decision.

Decisions are numbered and grouped by the spec topic they support; keep related decisions adjacent and reference them from the requirements they justify.

Record only non-obvious choices: the alternatives considered, the tradeoffs, and why the rejected options were rejected — the things someone would get wrong or undo without this file. Obvious choices and routine design decisions don't belong here.

## 0001. Machine-specific values and secrets use `EnvironmentFile`, not `Environment=`

### Context

Quadlet `Environment=` keys merge per variable across drop-ins, which makes them look like a convenient place for any value: a drop-in could override a single variable without touching the rest. We still keep secrets and machine-specific values out of image units and drop-ins, in a root-only `EnvironmentFile` instead.

### Decision

Image units bake only non-secret stable defaults as `Environment=`. Setup scripts write machine-specific values (URLs, tokens, API keys, encryption keys) to a `0600` root-only `EnvironmentFile` referenced by the image unit.

### Rationale

- The Quadlet generator translates `Environment=NAME=VALUE` into `--env NAME=VALUE` arguments on the generated service's `ExecStart`. Those values are visible to any local user via `systemctl cat`, `systemctl show -p ExecStart`, `ps`, and `/proc/<pid>/cmdline`. `EnvironmentFile=` puts only the file path on the command line; values stay in the root-only file.
- The env file's existence is the setup-complete signal: units gate on `ConditionPathExists=` and the login offer checks the same file. A file is a clean boolean; drop-ins are user customization territory where existence is ambiguous.
- Ownership separation: setup rewrites the env file wholesale, so it is safe to regenerate; user overrides use the systemd layering mechanism instead. A non-secret override is a single `Environment=` line in a `20-` drop-in, since podman applies `--env` after `--env-file` and inline values therefore win per variable. Only secret overrides need the heavier form — a user-owned env file referenced by the drop-in, where later-`EnvironmentFile` precedence makes it win. The env-file indirection exists solely to keep values out of `ExecStart`, so it is not applied to values with no confidentiality requirement.
- The same reasoning covers SMB share credentials in a generated `.volume` file: Quadlet turns `[Volume] Options=` into `--opt o=...` on the volume service's `ExecStart`, so an inline `password=` would be readable with `systemctl cat`, `ps`, and `podman volume inspect`. The customizer writes a `0600` root-only `credentials=` file instead, which also sidesteps `mount.cifs`'s inability to parse a password containing a comma on the command line.

## 0002. Live-media `bootc install`, not disk-image provisioning

### Context

Fedora's bootc docs call converting the container to a disk image with bootc-image-builder (ISO/raw/qcow2) the more common way to provision new systems. The uCore base this repository builds on does not support interactive installers; its images are installed with `bootc install to-disk`.

### Decision

Bare-metal installation is documented as booting live media and running `bootc install to-disk` from a container of the image itself. CI publishes container tags only; no installer ISOs or disk images are generated.

### Rationale

- uCore has no interactive installer to boot, so a forked installer ISO would be ours to build and maintain; `bootc install to-disk` is upstream-supported and applies the image's own configuration during install.
- A live Fedora desktop plus one command covers every variant with no per-variant installer artifacts.
- `bootc-image-builder` remains available to users who need machine images (cloud, qcow2); we simply don't publish or maintain those artifacts.

## 0003. Temporary `core` password, SSH key shared to `core` at first boot

### Context

Fedora bootc base images ship no default credentials: root exists with no password, and access is expected via injected SSH keys. Our audience installs homelab servers interactively and needs a console login out of the box. `bootc install --root-ssh-authorized-keys` can only write root's `authorized_keys` (it runs before any user exists).

### Decision

Images provision a `core` user (wheel/sudo) with the temporary password `core` and `chage -d 0`, forcing a password change at first login. A first-boot service copies root's `authorized_keys` to `core` (only when `core` has none), so a headless install key works for `core` as well as root.

### Rationale

- A console password is the simplest usable first login for interactive bare-metal installs; forced rotation means the well-known default is never a standing credential.
- Copying the installer key to `core` keeps headless installs working for the account that owns the home directory and setup flow, without inventing a new key-provisioning mechanism.

## 0004. greenboot-rs health checks with automatic rollback; registry reachability is warn-only

### Context

These images run headless on homelab networks. When a `bootc upgrade` (manual or automatic) lands a bad update, nobody is at the console to notice, and the machine stays broken until someone finds it. bootc already keeps the previous deployment as a rollback point (`bootc rollback`), but applying it is a manual act. A health-check framework must decide which failures are allowed to reboot or roll back the machine; a wrong choice here creates boot loops worse than the original breakage.

### Decision

Every image installs `greenboot` and `greenboot-default-health-checks` (the Rust implementation, `greenboot-rs`, which is bootc-aware) with `greenboot-healthcheck.service` enabled. Checks are tiered:

- **Required** (may reboot and roll back): generic boot-health checks and one per-variant check that the variant's purpose container reaches running state. Each service check contains its own poll loop; the health-check unit carries a `TimeoutStartSec` drop-in sized for the one slow-but-legitimate case (the first boot after a `bootc switch`, when the app image is not yet cached and podman pulls it in-line), and the check distinguishes an in-progress pull from a stuck service by watching for the image to appear in local storage.
- **Wanted** (warn-only, never acts): update-platform (GHCR) reachability.
- The default package's hardware-watchdog and repository-DNS checks are disabled in the shipped `/etc/greenboot/greenboot.conf`.

Rollback protection is always on and has no per-machine toggle.

### Rationale

- greenboot's reboot/rollback machinery arms only at the shutdown where bootc just staged a new deployment (`greenboot-set-rollback-trigger.service` hooks `ostree-finalize-staged.service`), so routine reboots of a healthy system can never trigger a rollback; the failure mode of a bad update becomes "three fast boot attempts, then you are back on the old image" instead of "broken until discovered."
- A failed check only ever fires on a boot that is already in a failed state, so the safety net cannot harm a healthy boot; that is why no opt-out toggle is offered. `systemctl mask greenboot-healthcheck.service` remains the documented escape hatch.
- Registry/network reachability stays wanted because a rollback cannot fix a network outage or a GHCR outage, and a required check pinned to a registry would boot-lock a machine whose owner switched images or registries. Warn-only makes it harmless in every one of those cases while still surfacing "further updates may not be possible" in the MOTD.
- The watchdog check presumes an armed hardware watchdog, which these images never configure; the repository-DNS check predates bootc (update sources are image refs, not ostree remotes) and duplicates the update-platform check. Both are disabled rather than removed so the package's update-platform check can still be used.
- Checks ship under `/usr/lib/greenboot/check/` (image-managed, updated with each image); `/etc/greenboot/` stays machine-local state users own, consistent with the drop-in philosophy elsewhere in the spec.

## 0005. Automatic OS updates: upstream bootc timer, disabled by default, gated on greenboot

### Context

Registry-based bootc images have no built-in updater (FCOS's zincati predates bootc and does not track ghcr tags). bootc upstream ships an opinionated `bootc-fetch-apply-updates.service/.timer` pair whose service runs `bootc upgrade --apply --quiet` — download, apply, and reboot when an update lands. Unattended rebooting is unacceptable to some homelab users, and applying updates without health checks would be riskier than today's manual flow.

### Decision

The upstream units ship in the image but the timer is not enabled; the default experience is unchanged manual updating. Users opt in per machine: enable the timer and add a `20-auto-update.conf` drop-in setting a quiet maintenance window (daily at a chosen time, randomized delay, `Persistent=true`, with the upstream `OnBootSec=`/`OnUnitInactiveSec=` list keys reset). A service drop-in adds `ConditionPathExists=/usr/libexec/greenboot/greenboot` so the update service no-ops on any image that does not ship greenboot.

### Rationale

- Reusing the upstream units avoids maintaining a parallel `spos-auto-update` unit with the same semantics; they arrive with the `bootc` package and their docs explicitly expect distributions to enable and retime them.
- Default-off keeps behavior identical to today's images and respects high-uptime users; enabling is one explicit act, and the installation customizer emits it.
- The greenboot condition makes automatic updates and rollback protection inseparable: if the host later switches to an image without greenboot, the timer keeps ticking but applying updates stops until protection exists again, so unattended update-and-reboot never happens unprotected.
- A fixed quiet window replaces undetectable "idle" heuristics; `Persistent=true` catches machines that were off when the window passed.

## 0006. Customizer `install.sh` takes the root partition and edits the one fresh deployment directly

### Context

The installation customizer's generated `install.sh` runs from a live environment right after `bootc install to-disk`, which wiped the disk: the sysroot it mounts contains exactly one deployment. Two choices are easy to get wrong: what device the script is given, and how the deployment is located inside the mounted sysroot.

### Decision

The script takes the installed system's root partition (e.g. `/dev/sda3`, found with `lsblk`), never the whole disk, because it mounts the argument directly. It resolves the deployment directory up front — `DEPLOYS=(/mnt/newroot/sysroot/ostree/deploy/*/deploy/*.[0-9])` under `nullglob` — and requires exactly one match, failing with "wrong device, or not a fresh install?" otherwise; an `EXIT` trap unmounts on every exit path. Files go into that single deployment only.

### Rationale

- A whole-disk argument cannot be mounted; accepting "disk or partition" would let the script fail (or mount the wrong filesystem) after the user already committed to the flow, so the contract is one unambiguous device type.
- Bash only expands a glob when the *complete word* matches existing paths: the earlier mid-path globs (`.../deploy/*.0/etc/...`) stayed literal, `install -D` happily created directory trees named `*`, and the script exited 0 having changed nothing. Resolving the array first is the only form that fails loudly (count check) instead of silently.
- `*.0` alone was wrong for the same reason: the bootversion alternates per deployment (`.0`/`.1`), so the glob must accept both.
- An earlier version looped over *every* deployment so drop-ins would also land in rollback targets. That was dropped: the flow is a fresh wipe-and-install, and writing into additional deployments risks corrupting state the script has no business touching. More than one match is now treated as a user error (wrong device) rather than something to silently accommodate.
- `bootc install mount` (bootc ≥ 1.17) can mount an offline deployment read-write in `/etc` and `/var`, but it refuses multi-deployment sysroots, keeps `/root` read-only, and is too new to exist on the live media users boot — so the manual mount stays.

## 0007. Post-install steps never `chroot` into the deployment (composefs)

### Context

The uCore base is Fedora CoreOS, which ships with composefs enabled: inside an ostree deployment directory, `/usr` is an empty mount point until boot (userspace lives in an EROFS composefs image mounted at boot). The customizer's generated `install.sh` needs post-file steps — authorizing SSH keys for root, enabling the auto-update timer — and the obvious tools (`chroot $DEPLOY systemctl enable`, `chroot $DEPLOY restorecon`) cannot work offline on such images.

### Decision

Everything the generated script runs against the mounted deployment uses host-side, offline-capable commands. Enabling the upstream timer creates its `[Install]` symlink directly (`ln -sfn /usr/lib/systemd/system/bootc-fetch-apply-updates.timer "$DEPLOY/etc/systemd/system/timers.target.wants/..."`), which is exactly what `systemctl enable` would create and resolves at boot once composefs mounts `/usr`. SSH keys are never written directly into `$DEPLOY/root/.ssh` (which would need an offline SELinux relabel sshd demands); instead the bundle ships an `/etc/tmpfiles.d/root-ssh.conf` drop-in — the same mechanism upstream bootc's `--root-ssh-authorized-keys` uses — and `systemd-tmpfiles` creates the correctly labeled `authorized_keys` at first boot.

### Rationale

- `chroot`-based steps fail with "No such file or directory" on composefs deployments, and `systemctl --root` also cannot read unit files from the unmaterialized `/usr/lib`; a silent mid-script failure under `set -e` would leave a half-installed system.
- Writing files *into* the deployment (`install -D` targeting `$DEPLOY/etc`) stays fine — those are real directories and the writing binary is the host's.
- The earlier approach (write `authorized_keys` into the deployment, then relabel with a `chroot restorecon` → `chcon -t ssh_home_t` → warning fallback chain) worked but was fragile: `chcon` hardcodes the policy label host-side and the chain left a silent mislabel path. The tmpfiles drop-in defers creation to first boot, where the policy engine itself labels the file — no relabeling problem exists at all.
- Upstream `bootc install --root-ssh-authorized-keys` is silently ignored on composefs images (bootc-dev/bootc#2535), so writing the drop-in ourselves is required regardless of what the installer supports.
- Trade-off accepted: because the drop-in lives in `/etc`, a key manually deleted from `authorized_keys` returns at the next boot until the drop-in is also removed; the page copy tells users this.
- Recording this because "just chroot and run systemctl" is the natural first instinct and would silently regress the auto-update and SSH scenarios.
