# Specification

This repository defines single-purpose bootable container images for homelab servers. Each published image is a small, focused, self-contained system: a uCore (Fedora CoreOS) base plus one purpose, updated through bootc. The root [README.md](README.md) catalogs the images and links to image-specific installation and administration instructions. The *why* behind these requirements lives in [DECISIONS.md](DECISIONS.md).

This repository is the hardware-neutral sibling of [strix-halo-server](https://github.com/BryanConradHart/strix-halo-server). Keep it free of hardware-specific kernel arguments and free of AI-focused workload stacks; those belong in strix-halo-server. Downstream repositories may extend the images published here.

Requirements are grouped by topic; keep closely related requirements together when adding or editing.

## Functional requirements

### Images and variants

- Provide reproducible, bootable single-purpose images that run on any x86_64 system supported by uCore. Do not add hardware-specific kernel arguments, tuned profiles, udev rules, or GPU/AI tooling.
- Keep each image minimal, predictable, and maintainable over time. One image, one purpose. Additional purposes get a new variant, not extra packages in existing images.
- Publish a base image carrying only the shared platform conventions (rootless service-account provisioning, rootful Podman enablement, signing trust policy) as a starting point for downstream repositories and user images; it ships no workload services. Variants in this repository build from uCore and share these conventions through `shared/` modules, not from the published base image.
- Follow BlueBuild guidance for shared recipe resources: keep configuration common to all variants in `shared/` as module files included with `from-file:`, with one source of truth. Keep variant-specific recipes, assets, and documentation together under `variants/<name>/`.
- Do not make a published variant a build prerequisite for another variant in this repository; build variants in parallel from the same source revision. Building on an already-published image from this or another repository is allowed.
- Give each published image a distinct, identifiable name prefixed with `single-purpose-os-` and provide a variant-specific README linked from the root README.

### Service deployment

- Enable uCore's rootful `podman-restart.service` in shared configuration so rootful Podman containers with an `always` restart policy restart at boot in every variant.
- For rootful Quadlet services intended to track registry tags, set `AutoUpdate=registry` and enable `podman-auto-update.timer` in the variant; container image updates are separate from bootc OS updates.
- For variants that run rootless Quadlets headlessly, ensure the user's home directory and linger marker exist before the user manager starts on every boot. Use tmpfiles rules rather than relying only on build-time writes to `/var`, because bootc preserves host `/var` across updates.
- Provision the `_spos` service account per-machine at boot with a `systemd-sysusers` drop-in pinned to a fixed UID/GID (5680), not with a build-time `useradd`. A build-time account lands in the image's `/etc`, which a `bootc switch` onto a system with a locally-modified `/etc/passwd` does not apply (bootc "system drift"), so the account can be missing after a switch. sysusers reconciles `/etc/passwd` at every boot regardless of the target system's existing contents. `_spos` is a dedicated nologin service account (underscore-prefixed per the sysusers convention), not a human login; debug it with `sudo runuser -u _spos -- ...`. Pin the UID/GID to a value unlikely to collide with an existing account so the rootless paths (`/run/user/5680`, `/usr/share/containers/systemd/users/5680`) and the tmpfiles rules stay valid, and so the default path creates our own clean account rather than adopting or modifying an existing user. Do not hard-code a dependency on a user name where a numeric UID suffices: resolve the account by its pinned UID and own rootless artifacts by that UID, so nothing breaks if the name resolves differently. The account is provisioned by every variant (it is the shared rootless service account); linger is per-variant, enabled only by variants that run a rootless service headlessly.
- Prefer deploying application workloads as Podman Quadlet units shipped in the image at `/usr/share/containers/systemd/`.
- Base each container unit on the upstream application's official Podman installation instructions (for example, Arcane's Podman setup guide) and express them as a Quadlet following `podman-systemd.unit(5)`; keep the unit in sync with upstream changes and link to them from the variant README.
- systemd should be what starts services. Prefer Quadlet over compose runtimes (docker-compose, podman-compose) and other container lifecycle managers; when Quadlet is a poor fit, podman-compose or docker compose is acceptable (a Quadlet `.compose` unit preferred), started by systemd at boot with its restart policy honored.
- Image-shipped services with a restart policy set `RestartSec=10s` so failures across services use a consistent retry delay.
- Image-backed Quadlet services set `TimeoutStartSec=600` to allow an uncached image to be pulled during startup without relying on systemd's shorter default timeout.
- Design image-shipped units to be customizable via official Quadlet drop-ins without editing the image unit. Bake non-secret stable defaults as `Environment=` (drop-ins override per variable); keep secrets and machine-specific values in an `EnvironmentFile` ([decision 0001](DECISIONS.md)). Keep machine-specific settings (bind mounts, extra devices, non-default ports, tunable resource limits) out of image units where a reasonable default exists, and document each supported customization's drop-in path and contents in the variant README.
- Host-directory customizations bind the configured path as-is; the customizer does not mount local disks. NFS/SMB-backed Podman volumes rely on the service's existing restart policy and retry delay; Greenboot still fails its bounded service check if the container remains down. On an update boot this may trigger rollback; on an ordinary boot, Greenboot retries and reports failure without rolling back when no rollback trigger is armed ([decision 0011](DECISIONS.md)).
- Quadlet list keys like `Volume=` accumulate across drop-ins and an empty value resets them; `Environment=` merges per variable. Never instruct users to copy a whole image unit into `/etc` as an override: the copy shadows the image unit and blocks its future updates.
- Aim for every variant to work with no customization and no interactive setup step, using baked defaults. Where a service needs a machine-specific secret to start, prefer generating a usable default at first boot (for example a randomly generated encryption key written once to a root-only env file) over prompting for it; only when no sensible default exists (for example an enrollment token that only exists after enrolling with another system) may the service require a value from the customizer, and then it must stay cleanly stopped with a non-interactive login hint rather than a broken start.
- Machine-specific values and credentials are applied through Quadlet drop-ins and env files, not interactive setup: the installation customizer generates them and they can be applied during a bare-metal install or dropped onto a running system ([decision 0001](DECISIONS.md)). Where a required value has no sensible default (for example an enrollment token that only exists after enrolling with another system), the unit may gate on its credential file and the login shell may print a short non-interactive hint pointing at the customizer; it must never run a setup program or prompt.

### Installation and updates

- Make the installation customizer the paved install path: each variant's bundle drives the complete flow — a fresh-install script that runs `bootc install to-disk` onto the target disk and places the generated files in the installed deployment before the first boot, and a bootc-switch script that places the files, switches the machine onto the image with `bootc switch`, and reboots into it. Each script is complete on its own: with no customization enabled it still installs or switches onto the image's baked defaults, so the generated scripts are visible and usable before any scenario is turned on. Any bare-metal path must leave a usable login account on first boot.
- After a bare-metal install the machine boots straight into working services using baked defaults; the installation customizer is how users supply machine-specific values and credentials, either at install time or on the running system ([decision 0001](DECISIONS.md)). Do not require a provisioning service or pre-authored configuration files.
- Let users add Quadlet drop-ins during installation: the docs show how to place a drop-in file into the installed system's `/etc` before the first reboot so it is active from first boot. The generated install script operates on the mounted deployment directories offline, without booting or chrooting into them ([decision 0006](DECISIONS.md), [decision 0007](DECISIONS.md)).
- Document the bootc installation and update paths in the root README and link to them from every variant README. The raw `bootc switch` / `bootc install to-disk` commands stay documented as after-the-fact reference — so users can extend a variant or roll their own install — with the customizer presented as the paved path. Baking customization into a user-built image (a BlueBuild image extending one of ours) is an explicitly supported alternative to drop-ins, not merely an advanced option, and the docs present it as such.
- Make routine updates reliable and low-effort: the operating system updates to the newest signed image build and reboots into it through one documented manual flow, and application containers update through Podman's auto-update mechanism, without requiring users to repeat the initial installation.
- Verify every post-update boot with greenboot health checks and roll back automatically when a required check keeps failing. Ship greenboot and its health-check service enabled in every image, with image-managed checks under `/usr/lib/greenboot/check/`: boot-health checks plus one per-variant check that the variant's purpose service reaches running state within a bounded wait ([decision 0004](DECISIONS.md)). The shipped `/etc/greenboot/greenboot.conf` disables the packaged watchdog and ostree-remote checks and replaces them with a bootc-aware update-platform check ([decision 0004](DECISIONS.md)).
- Keep health checks tiered by consequence: only failures an image update could cause may be required checks that can roll the machine back; reachability of the update registry or the network stays a wanted (warn-only) check so outages and registry changes can never roll back or lock the boot ([decision 0004](DECISIONS.md)).
- Ship automatic OS updates disabled by default: the upstream `bootc-fetch-apply-updates` timer is present but not enabled, so the default update flow stays manual: the user decides when to stage and apply an update. Users opt in per machine with a drop-in that enables the timer and sets a quiet maintenance window, and the update service is conditioned on greenboot being present so unattended updates never run without rollback protection ([decision 0005](DECISIONS.md)).
- To the extent feasible and without introducing an anti-pattern, make host changes owned solely by an image lifecycle-bound: when switching away from that image, its configuration, service enablement, accounts, and runtime markers should disappear or be safely reconciled. Use bootc's image-managed `/usr` and three-way `/etc` merge where suitable; provide explicit, safe reconciliation for unavoidable persistent effects, especially under `/var`, rather than assuming bootc removes them.
- Preserve user-owned state across image switches. Service data and downloads, along with user-authored service settings and customizations, belong in clearly separated user-owned persistent storage (normally the service user's home) and must never be removed by image cleanup.
- User-authored Quadlet drop-ins and other machine-local configuration under `/etc` must survive `bootc upgrade` and `bootc switch`; keep them distinct from image-owned defaults so switching images can replace those defaults. Do not rely on anything written under `/usr` persisting across an image update, and do not write machine-specific state into image units.
- Keep deployment and update behavior consistent across supported installation paths, and update the README and this specification when those user-facing workflows change.

## Non-functional requirements

### Ease of adoption and maintenance

- Installing and keeping an image updated must be easier than assembling the same setup by hand on an existing Linux homelab server. Support routine updates without repeating installation.

### Security

- Never bake machine-specific credentials into the image. Keep credentials and machine-specific secrets out of recipes, source files, image builds, and published images; provision secrets on the installed host. Store credentials in root-only host files.

### Reproducibility

- Make container image tags reproducible and identifiable for every variant. Users should be able to follow the `latest` tag or select a specific version tag for repeatable deployment.

### Validation

- Validate every image recipe in CI on pull requests, and publish all variants from the build workflow on merge to `main`. Keep builds independent and parallel.
- Publish images to GHCR with the BlueBuild GitHub action and cosign signing. Do not generate or publish installer ISOs and do not create GitHub Releases in CI; publish identifiable container image tags instead.
- Stage shared BlueBuild file assets into each variant's build context with `scripts/prepare-variant-files.sh` before validation and publishing.
- Sign published images with cosign using the repository's `cosign.pub` key pair, and verify signatures in CI after publishing. The signing secrets (`COSIGN_PRIVATE_KEY`, `COSIGN_PUBLIC_KEY`) are the same values configured in strix-halo-server so the shared trust policy verifies images from both repositories.
- Rebuild images weekly on a schedule to pick up upstream security fixes, in addition to building on merge to `main`.
- Update related user-facing documentation when behavior or supported workflows change.
