# Single-Purpose OS (Base)

The minimal platform image: uCore plus the single-purpose-os conventions — the `core` login account, rootful Podman with restart-at-boot, and the cosign trust policy for this family's images. There is little reason to run this image directly; it exists as the common starting point that the [strix-halo-server](https://github.com/BryanConradHart/strix-halo-server) variants and your own images build on.

Image: `ghcr.io/bryanconradhart/single-purpose-os-base`

## Install

This image is not meant to be installed directly. It is the common starting point that the [strix-halo-server](https://github.com/BryanConradHart/strix-halo-server) variants and your own images build on — install one of those instead, each with its own installation customizer. To build your own image on this base, see [Building your own image](#building-your-own-image). If you do need to boot the base itself (for example to test a recipe change), the root [installation instructions](../../README.md#install) apply with `ghcr.io/bryanconradhart/single-purpose-os-base` as the image.

## Running your own containers

The base image ships no workload services. Deploy long-running containers as rootful Podman Quadlet files in `/etc/containers/systemd/`, which survives `bootc upgrade` and `bootc switch`. Quadlet services start at boot, are managed with `systemctl`, are restarted at boot by `podman-restart.service` (enabled in this image), and update themselves via `podman-auto-update.timer` (also enabled) when you set `AutoUpdate=registry`. A minimal service looks like this:

```ini
# /etc/containers/systemd/hello.container
[Container]
Image=docker.io/library/nginx:alpine
PublishPort=8080:80
AutoUpdate=registry

[Install]
WantedBy=multi-user.target
```

Then generate and start it:

```bash
sudo systemctl daemon-reload
sudo systemctl start hello.service
```

To have your own Quadlet present from the first boot instead of adding it after login, write the file with any editor, then place it on the target system while installing with `bootc install to-disk`: after the installer finishes and before you reboot, mount the installed system's root partition (check with `lsblk`; for example `/dev/nvme0n1p3`) and copy the file into its `/etc`. The deployment directory contains an unpredictable checksum, so find it with a glob — right after a fresh install there is exactly one:

```bash
sudo mkdir -p /mnt/newroot
sudo mount /dev/REPLACE_WITH_ROOT_PARTITION /mnt/newroot
shopt -s nullglob   # a glob matching nothing expands to nothing, not a literal '*'
DEPLOYS=(/mnt/newroot/sysroot/ostree/deploy/*/deploy/*.[0-9])
shopt -u nullglob
[ ${#DEPLOYS[@]} -eq 1 ] || { echo "expected exactly one deployment - wrong device?" >&2; exit 1; }
DEPLOY="${DEPLOYS[0]}"
sudo install -D -m 0644 hello.container \
  "$DEPLOY/etc/containers/systemd/hello.container"
sudo umount /mnt/newroot
```

The [installation instructions](../../README.md) cover the same technique for drop-ins, which modify services that an image already ships.

## Building your own image

Point a [BlueBuild](https://blue-build.org/) recipe at this image to get a blank slate with the platform conventions already in place — see [Customizing by extending an image](../../README.md#customizing-by-extending-an-image-advanced) in the root README.

## Updates

After installation, upgrades are handled through bootc. Check the current image state and upgrade to the newest build:

```bash
sudo bootc status
sudo bootc upgrade --apply
```

To switch directly to a specific image tag:

```bash
sudo bootc switch --transport registry ghcr.io/bryanconradhart/single-purpose-os-base:vYYYY.MM.DD-HHMMSS-rRUN_NUMBER
sudo systemctl reboot
```

Each build publishes a `latest` tag and a versioned tag in the form `vYYYY.MM.DD-HHMMSS-rRUN_NUMBER`. See the [published image page](https://github.com/BryanConradHart/single-purpose-os/pkgs/container/single-purpose-os-base) for available tags.

The image health-checks each boot after an update and rolls back automatically if the update turns out to be broken — see [Automatic rollback after a failed update](../../README.md#automatic-rollback-after-a-failed-update). Automatic OS updates are opt-in; see [Automatic OS updates](../../README.md#automatic-os-updates-optional-off-by-default).
