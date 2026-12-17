# Decisions

The reasoning behind choices in [SPEC.md](SPEC.md). When editing the spec, do not violate these decisions; when a spec change conflicts with one, ask the user whether to change the spec or the decision.

Decisions are numbered and grouped by the spec topic they support; keep related decisions adjacent and reference them from the requirements they justify.

Record only non-obvious choices: the alternatives considered, the tradeoffs, and why the rejected options were rejected — the things someone would get wrong or undo without this file. Obvious choices and routine design decisions don't belong here.

## 0001. Machine-specific values and secrets use `EnvironmentFile`, not `Environment=`

### Context

Quadlet `Environment=` keys merge per variable across drop-ins, which makes them look like a convenient place for any value: a drop-in could override a single variable without touching the rest. We still keep secrets and machine-specific values out of image units and drop-ins, in a root-only `EnvironmentFile` instead.

### Decision

Image units bake only non-secret stable defaults as `Environment=`. The installation customizer writes machine-specific values (URLs, tokens, API keys, encryption keys) to a `0600` root-only `EnvironmentFile` referenced by the image unit; where a service cannot start without a secret that the user did not supply, a small first-boot unit generates one into the env file once (and never overwrites an existing file).

### Rationale

- The Quadlet generator translates `Environment=NAME=VALUE` into `--env NAME=VALUE` arguments on the generated service's `ExecStart`. Those values are visible to any local user via `systemctl cat`, `systemctl show -p ExecStart`, `ps`, and `/proc/<pid>/cmdline`. `EnvironmentFile=` puts only the file path on the command line; values stay in the root-only file.
- The env file stays the natural home for machine-specific values even without interactive setup: it is a clean boolean for gating (units that genuinely cannot run without a credential gate on `ConditionPathExists=`), it keeps values out of `ExecStart`, and the customizer writes its contents the same way for a fresh install and for a running system.
- Ownership separation: the env file holds only generated or customizer-written values, so it is safe to regenerate; user overrides use the systemd layering mechanism instead. A non-secret override is a single `Environment=` line in a `20-` drop-in, since podman applies `--env` after `--env-file` and inline values therefore win per variable. Only secret overrides need the heavier form — a user-owned env file referenced by the drop-in, where later-`EnvironmentFile` precedence makes it win. The env-file indirection exists solely to keep values out of `ExecStart`, so it is not applied to values with no confidentiality requirement.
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

## 0003. No default login account; root is the only login, `_spos` is a service account

### Context

Fedora bootc base images ship no default credentials: root exists with no password, and access is expected via injected SSH keys. Earlier images provisioned a `core` login account with a temporary password so an interactive installer had a console login out of the box. That account is gone (see decision 0013): the images no longer create a human login account at all.

### Decision

The images ship no default login account and no default password. Root is the only login account, reached with the SSH key supplied at install (`bootc install --root-ssh-authorized-keys` or the customizer's SSH-keys scenario). The `_spos` account is a nologin service account for the rootless workload, not a login (decision 0013); debug it with `sudo runuser -u _spos -- ...`.

### Rationale

- A dedicated default login account with a well-known temporary password is a standing credential and a liability; requiring the installer to supply an SSH key (which the paved path already does) is cleaner and matches how headless servers are actually accessed.
- The rootless workload does not need a login account; it needs a UID with a home directory and linger, which `_spos` provides without being loggable-in.
- The SSH-keys customizer scenario still writes root's `authorized_keys`; the old "copy the key to the login account" step is no longer needed because there is no second login account.

## 0013. Provision `_spos` with systemd-sysusers at boot, not build-time `useradd`

### Context

The rootless Arcane and Pangolin support needs a user account: the rootless Quadlet units live under a per-UID search path, the rootless Podman socket lives under `/run/user/<uid>`, and the home directory and linger marker are per-user. Earlier images created a `core` login account at image build time with a `provision-user.sh` script that ran `useradd` inside the container build, writing the account into the image's `/etc/passwd`, `/etc/group`, and `/etc/shadow`. But `bootc switch` does not create that account on an existing system: on initial install the image's `/etc/passwd` is applied, while on a subsequent `bootc switch`/update a locally-modified `/etc/passwd` sends image user changes to `/usr/etc/passwd`, where they never take effect (bootc "system drift"). A system switched from a distro with no matching user would have no account, leaving the rootless pieces referencing a nonexistent user. A server is also not guaranteed to have any regular user at all.

### Decision

The images provision a dedicated `_spos` service account per-machine at boot with a `systemd-sysusers` drop-in (`/usr/lib/sysusers.d/single-purpose-os-spos.conf`), pinned to a fixed UID/GID of 5680, with a `video` group membership and a nologin shell. The build-time `provision-user.sh` and the `core` login account are removed. The home directory and linger marker are created by tmpfiles (owned by numeric UID/GID 5680), the subordinate ID ranges are keyed by numeric UID 5680, and the rootless paths (Quadlet `users/5680`, `/run/user/5680`) use that UID — so no runtime piece depends on the account name resolving.

### Rationale

- This is the pattern bootc's own users-and-groups guidance recommends for exactly this situation: use `systemd-sysusers` instead of allocating a user at build time. sysusers runs client-side at every boot and reconciles `/etc/passwd` against the declaration, so it works regardless of what the target system's `/etc/passwd` already contains — no dependence on the image's `/etc` being applied, which sidesteps the drift problem entirely.
- The account is a dedicated service account, not a human login: the underscore prefix follows the sysusers convention for service accounts (unlikely to clash with administrator-created users), and the nologin shell means it cannot be logged into. Debugging is done as root with `sudo runuser -u _spos -- ...`, which needs no login.
- The UID/GID is pinned to 5680 — a fixed, arbitrary value well above the system range (100-999) and below `UID_MAX`, chosen to be unlikely to collide with an existing account. Pinning keeps the rootless Quadlet search path (`/usr/share/containers/systemd/users/5680`), the runtime directory (`/run/user/5680`), and the tmpfiles rules stable; sysusers allocates dynamically unless given an explicit ID. A high, arbitrary UID was chosen over the conventional 1000 specifically to *avoid* colliding with (and having to adopt or modify) an existing human account: the default path creates our own clean account rather than touching someone else's.
- Conflict handling: if a different account already holds UID 5680, sysusers will not create `_spos` on a taken UID (it places `_spos` elsewhere or skips), and the rootless stack would then reference the wrong UID. A boot-time guard (`rootless-provisioned.service`) checks that `_spos` is actually at UID 5680 and fails with a clear journal message if not, giving an early, diagnosable signal; the greenboot purpose check is the enforcement backstop that rolls back a host where the rootless stack cannot run. (Making the UID admin-selectable — so an admin can deliberately reuse an existing user — is a possible future extension; the UID is declared in one place, `spos-sysusers.conf`, to keep that change localized.)
- Keeping the change declarative and image-managed (a drop-in under `/usr/lib`) matches the repo's existing tmpfiles/udev-rule patterns and is lifecycle-bound: switching away from the image removes the drop-in.
- Resolving the account by numeric UID (5680) rather than by name in the subuid/subgid ranges, tmpfiles ownership, and the rootless paths means nothing breaks if the account name resolves differently.
- The account is provisioned by every variant (shared module), because it is the shared rootless service account; linger remains a per-variant decision, enabled only by variants that run a rootless service headlessly (Pangolin, Arcane), not by the base.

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

## 0006. Customizer `install.sh` takes the target disk, installs the image, and edits the one fresh deployment directly

### Context

The installation customizer's generated `install.sh` is the whole fresh-install flow: run from a live environment, it runs `bootc install to-disk --wipe` on the disk it is given, then mounts the result and places the generated files in the deployment it just created. The sysroot it mounts contains exactly one deployment. Two choices are easy to get wrong: what device the script is given, and how the deployment is located inside the mounted sysroot.

### Decision

The script takes the whole target disk (e.g. `/dev/nvme0n1`, found with `lsblk`) because it installs onto it, and warns loudly in its header that the disk is erased. After the install it mounts each partition of that disk in turn and keeps the one whose sysroot yields a deployment directory — the root partition's name is not knowable in advance, and the deployment marks its own partition. The deployment directory is resolved with a root-privileged `ls` of `.../deploy/*.[0-9]` (the mount is root-only); an `EXIT` trap unmounts on every exit path, and if no partition yields a deployment the script fails with "wrong device?". Files go into that single deployment only. When the bundle carries no files (no scenario enabled) the script omits the mount-and-place section entirely and is a plain `bootc install to-disk`, so the same generator produces a working defaults-only installer.

### Rationale

- Making the bundle the complete installer keeps the customizer the single paved path: one command from live media instead of a README step plus a script step, with no chance of running the file-placement script before or after the wrong install.
- The partition is discovered rather than asked for because the script already knows the disk and the deployment marks its own partition; asking the user for a second device after they passed one invites passing the wrong one.
- The deployment path is resolved to a real complete path (`DEPLOY=$(sudo sh -c 'ls -d .../*.[0-9]')`) before any file write, never left as a glob inside an `install -D` destination: bash only expands a glob when the *complete word* matches existing paths, so the earlier mid-path globs (`.../deploy/*.0/etc/...`) stayed literal, `install -D` happily created directory trees named `*`, and the script exited 0 having changed nothing.
- `*.[0-9]` and not `*.0`: the bootversion alternates per deployment (`.0`/`.1`), so the pattern must accept both.
- Files go into the deployment the fresh install created on the named disk only. An earlier version looped over *every* deployment so drop-ins would also land in rollback targets; that was dropped — writing into additional deployments risks corrupting state the script has no business touching.
- The generated script takes the first deployment the `ls` yields rather than asserting exactly one, because `--wipe` guarantees a single fresh deployment on the disk it just wrote. The README's manual drop-in flow keeps the stricter "exactly one" check because a reader runs it by hand on a disk that may already hold rollback deployments — there the count guard catches a wrong device; here the wipe already reduced the ambiguity to one.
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

## 0008. Pangolin runs as rootless user Quadlets with boot-time linger, gated on `/etc/pangolin/config`

### Context

Pangolin's official self-host guide for Podman Quadlets deploys the stack (Pangolin, Gerbil, Traefik in one pod) rootless, and this variant reuses those units verbatim. That collides with two of this project's rules: machine config must live under `/etc` to survive `bootc switch` (the guide puts it under the user's home), and headless machines must come up with their service running after a reboot even though nobody ever logs in as the rootless user.

### Decision

The four upstream units ship unmodified under `/usr/share/containers/systemd/users/5680/` (_spos's Quadlet search path), and every adaptation lives in per-unit `10-image.conf` drop-ins: each gains `ConditionPathExists=/etc/pangolin/config/config.yml` (the gate), absolute `:z`-labeled volume paths replacing the guide's relative ones, and Gerbil's `AddCapability=` reset to `NET_ADMIN` alone. A shared tmpfiles rule creates `/var/home/_spos` and recreates `/var/lib/systemd/linger/_spos` early on every boot. The image provisions a subuid/subgid range for _spos's pinned UID (5680), enables Podman's user `podman-auto-update.timer` via the blue-build `systemd: user: enabled:` module, and sets `net.ipv4.ip_unprivileged_port_start=80` host-wide in `/usr/lib/sysctl.d` (the guide's "option 1" for binding 80/443 rootless). The config tree `/etc/pangolin/config` is created and owned by UID 5680 through a tmpfiles drop-in. The `_spos` account itself is provisioned at boot by the shared sysusers drop-in (decision 0013).

### Rationale

- Linger is the only supported way to start `user@5680.service` at boot without a login; once the user manager runs, the Quadlet generator auto-enables the units via their `[Install] WantedBy=default.target`, so no enable step (and no chroot, per 0007) is needed for the stack itself. The home directory and linger marker are ensured by tmpfiles rather than only during image construction: `/var` is persistent host state and an update cannot repair a missing build-time file there.
- Subordinate UID/GID ranges are account database entries, not filesystem objects for tmpfiles to create; systemd-sysusers does not manage these ranges. The build-time script adds them only when absent, keyed by _spos's pinned UID (5680) rather than the account name, preserving any existing mappings in the image.
- Config under the home directory would be destroyed by a `bootc switch`; `/etc/pangolin/config` follows the same persistence rule as every other variant, at the cost of restating the volume mounts with absolute paths (list keys accumulate across drop-ins, so the drop-in resets `Volume=` first).
- `SYS_MODULE` is never in the user namespace's bounding set, so Gerbil's upstream capability list can only be trimmed, not kept; the WireGuard kernel module still autoloads host-side when the tunnel is created, so `NET_ADMIN` alone works.
- The unprivileged-port sysctl must be host-wide: rootless `pasta` binds the published ports in the host network namespace as `_spos`.
- Every unit is gated on the gate file because an unconfigured Pangolin crash-loops (it refuses to start without `config.yml`), and a crash-looping purpose service fails greenboot and trips rollback; a conditioned skip is the honest "not configured yet" state, same as the other variants.
- Recording this because the natural reading of "reuse upstream" is "copy the guide's layout", which would put secrets in the home dir and leave the stack dead until someone logs in.

## 0009. Pangolin's ports are opened by the image, never by shipping firewalld zone files

### Context

The Pangolin pod publishes 80/tcp, 443/tcp and 51820/21820/udp, and the base image (uCore) installs firewalld with the Fedora server profile while leaving the service disabled, so inbound is unrestricted by default. The obvious way to guarantee the ports stay reachable is to ship zone files under `/usr/lib/firewalld/zones/` that reference them; the alternative the docs took was telling users to open the ports themselves.

### Decision

The image ships only a firewalld *service* definition (`/usr/lib/firewalld/services/pangolin.xml`) and a drop-in on `firewalld.service` whose `ExecStartPost` adds that service to whatever zone firewalld already reports as default. No zone file is shipped, and nothing enables or starts firewalld. The variant README says the ports are handled rather than listing them as a manual step.

### Rationale

- firewalld has no drop-ins for zones: a file in `/etc` (or `/usr/lib`) fully replaces the packaged one, so shipping a copy of `FedoraServer.xml`/`public.xml` freezes Fedora's definition against future image updates, and a copy that drifts from the real one can drop `ssh` and lock a headless host out.
- Adding to the *current* default zone rather than naming one means the image keeps working if the user changes zones, and it never overrides their choice.
- Running from `firewalld.service`'s `ExecStartPost` makes it self-maintaining: enabling firewalld later takes effect on that start instead of waiting for a reboot, and while firewalld stays disabled none of it runs, so the default stays untouched.
- The adder always exits 0 and adds at runtime as well as permanently: a failing `ExecStartPost` would fail firewalld itself, and `firewall-cmd --reload` would trigger `FlushAllOnReload` and wipe the rules netavark added for Podman's rootless port forwarding.
- Rootless published ports are not blocked by firewalld's own settings (`StrictForwardPorts` does not apply to rootless), and netavark auto-trusts Podman subnets, so the default zone is the only thing that can drop these ports.
- Recording this because "ship the zone files the image owns" is the intuitive fix and is the one option that can brick remote access.

## 0010. The Arcane variants support rootless projects through boot-time linger, while the agent and manager stay rootful

### Context

Arcane Manager and the Arcane Agent manage containers on the host through a mounted Podman socket. As shipped, both ran as system Quadlets against the rootful `podman.socket` only, so Arcane could manage rootful projects but had no way to reach a rootless Podman: a headless host has no logged-in user, so the rootless user manager's (and its `podman.socket`) never started, and rootless projects could not run at all.

### Decision

The agent and manager stay rootful system Quadlets — they keep using the rootful `podman.socket` for themselves. To add rootless support, the image provisions the same rootless prerequisites the Pangolin variant uses (see 0008): a `_spos` home directory and linger marker created by tmpfiles, plus a subuid/subgid range added at build time keyed by _spos's pinned UID (5680). It also enables the user `podman.socket` and `podman-auto-update.timer` in `_spos`'s user manager. The agent and manager each additionally mount `_spos`'s rootless socket (`/run/user/5680/podman/podman.sock`) and gain `Requires=`/`After=` on `user@5680.service` so the socket exists before they start. Arcane therefore reaches rootful projects through the rootful socket and rootless projects through the mounted rootless socket, with one agent service and one user Podman service. The `_spos` account itself is provisioned at boot by the shared sysusers drop-in (decision 0013).

### Rationale

- Rootful and rootless Podman are inherently two instances (two UIDs), so "one socket for both" is impossible; the honest model is one service per side, reached through their own socket. Keeping the agent/manager rootful avoids relocating them and avoids making linger a hard requirement for the agent's own startup beyond the user manager it now depends on.
- Linger is the only supported way to start `user@5680.service` (and therefore the user `podman.socket`) at boot without a login; this is the same mechanism 0008 relies on. Recreating the home directory and marker from `/usr/lib/tmpfiles.d` is important because `/var` survives image updates and build-time files there cannot repair a host that lacks them.
- `Requires=`/`After=` on `user@5680.service` guarantees the rootless socket file exists before the bind mount is resolved at container start; without it a missing source would fail the agent/manager start.
- Enabling the user `podman.socket` (not just the auto-update timer) is required because Arcane connects to the rootless Podman *API*; the timer alone would not expose the socket.
- Recording this because the natural assumption is that a rootful agent can only manage rootful projects, and that adding rootless means moving the agent itself to rootless — neither of which is necessary.

## 0011. Retry unavailable network-backed Podman volumes

### Context

The shared installation volume customizer supports NFS/SMB-backed Podman volumes; Arcane Manager currently exposes it, and other variants may use it in the future. A network share may be unavailable when the host boots. A fast mount failure can trigger several service restarts in quick succession and hit systemd's default start-rate limit. All image-shipped services that restart use a consistent 10-second delay, while preserving their existing restart mode, start-rate limit, and finite startup timeout. Greenboot must still report a persistent startup failure: unavailable storage during an update boot may indicate a bad deployment, while ordinary boots have no rollback trigger.

### Decision

Every restartable service unit sets `RestartSec=10s`; NFS/SMB volume customizations rely on that base-unit policy and do not replace the service's restart mode, start-rate limit, or finite startup timeout. A fast failed start is retried after the delay; a blocked mount remains subject to the unit's startup timeout. NFS mounts may wait for their server. Greenboot uses its normal bounded service check: if the container remains down, the check fails. On update boots this may trigger rollback; on ordinary boots, Greenboot retries and reports failure but cannot roll back without an armed trigger. A missing application image still gets its longer pull deadline. Host-directory customizations only bind the specified path; they do not manage host disk mounts.

### Rationale

- The same delay across restartable services avoids rapid retry loops without disabling systemd's default start-rate limit; a separate start-limit override is unnecessary.
- A hard NFS mount can wait for a server to return, while SMB and failed NFS starts can be retried by systemd.
- Network shares are normally available during an OS update; if the new deployment cannot use one, rolling back may restore the working configuration. After an outage, systemd continues retrying the service independently, and Greenboot's finite retries provide a warning without rolling back the unchanged deployment.
- The customizer does not identify or mount local drives because their device IDs and filesystems are host-specific; those mounts belong in host configuration or an image extension. Keeping remote-volume retry behavior generic lets future variants use the feature without adding variant-specific retry logic.

## 0012. Allow image pulls to finish during service startup

### Context

Quadlet starts an uncached container image by running Podman, which pulls the image inline. systemd supervises that process and applies its startup timeout without understanding pull progress; its default timeout can terminate a slow but active pull.

### Decision

Every image-backed Quadlet service sets `TimeoutStartSec=600`. User-provided drop-ins may override the timeout for environments that need more or less time.

### Rationale

- Ten minutes accommodates a slow initial registry pull while keeping startup bounded; this matches the existing Greenboot pull deadline.
- The Arcane Manager and Pangolin units already use this timeout; applying it consistently avoids first-start failures in other variants.
