# Single-Purpose OS (Arcane Manager)

This image turns a homelab server into an [Arcane](https://github.com/getarcaneapp/arcane) management host. It exposes the manager web interface on TCP port `3552` and connects to the host's Podman service. Access to the Podman socket allows full control of containers on the host; restrict access to trusted administrators and networks.

For rootful Podman systemd and Quadlet management, the manager runs as root in its container, mounts the host system D-Bus socket, and shares the writable `/etc/containers/systemd` directory used for installed Quadlets. Treat manager access as privileged host administration.

Image: `ghcr.io/bryanconradhart/single-purpose-os-arcane-manager`

## Install

On a system already managed by bootc, switch to this image and reboot:

```bash
sudo bootc switch --transport registry ghcr.io/bryanconradhart/single-purpose-os-arcane-manager:latest
sudo systemctl reboot
```

For a clean installation on new hardware, boot a live environment such as the [Fedora Workstation Live image](https://fedoraproject.org), connect to the network, and install the image directly onto the target drive. Identify the drive with `lsblk -o NAME,SIZE,MODEL,TYPE,MOUNTPOINTS` — the command below erases it, so double-check the device path and do not select the live USB:

```bash
sudo podman run --rm --privileged --pid=host \
  -v /var/lib/containers:/var/lib/containers \
  -v /dev:/dev \
  --security-opt label=type:unconfined_t \
  ghcr.io/bryanconradhart/single-purpose-os-arcane-manager:latest \
  bootc install to-disk --wipe --generic-image /dev/REPLACE_WITH_TARGET_DISK
```

Reboot, then sign in as `core` with the temporary password `core` and choose a new password. For a headless install, mount your public key into the container with `-v "$HOME/.ssh/id_ed25519.pub:/tmp/key.pub:ro"` and add `--root-ssh-authorized-keys /tmp/key.pub` to the install command; the key authorizes root, and first boot also installs it for `core`. See the root [installation instructions](../../README.md) for the full details.

## Install with customization

A drop-in can be applied to a running system, or during a bare-metal install as shown above, where it is active from the first boot. The [installation customizer](https://bryanconradhart.github.io/single-purpose-os/install/arcane-manager.html) builds the files for the common scenarios — moving projects to a host path, setting the URL the manager is reached at, changing the published port, supplying your own encryption key in a root-only env file, and more — and presents the exact commands that copy them into the installed system before you reboot. Setup writes its own `10-` files to the same directory; yours sort at `20-` or higher and setup never touches them, and on login it asks only for required values you haven't supplied.

To customize beyond the customizer's scenarios, write drop-ins by hand following the [customization guide](../../README.md#customizing-services-with-quadlet-drop-ins) — merge rules, list resets, and env-file handling are covered there. Never copy the whole shipped unit into `/etc` to edit it: the copy blocks all future updates to the service.

## Setup after first login

After installing the image and signing in, setup is offered automatically if it has not been completed. It configures the URL administrators will use to reach Arcane Manager and asks where to store projects. If you supplied those values through a drop-in during [Install with customization](#install-with-customization), setup skips them; it always generates the encryption key unless you supplied one too.

The setup saves the URL and encryption key to `/etc/arcane/manager.env` (root-only). Back the file up together with Arcane's data: if the key is lost, existing manager data becomes inaccessible. Never change the key once set — existing data cannot be re-encrypted.

Open the configured URL (direct access is `http://<host>:3552`) and sign in as `arcane`. Arcane generates the initial password on first start and writes it to `initial-admin-password` inside its data volume, then requires a new password at first login:

```bash
sudo podman exec arcane-manager cat /app/data/initial-admin-password
```

Restrict access to trusted administrators; use HTTPS through a reverse proxy when accessing the manager remotely.

To change the URL later, set `ARCANE_APP_URL` in a drop-in of your own — inline values win over setup's env file, and your change stays separate from the file holding the encryption key (see the [installation customizer](https://bryanconradhart.github.io/single-purpose-os/install/arcane-manager.html) or the [customization guide](../../README.md#customizing-services-with-quadlet-drop-ins)) — then apply it:

```bash
sudo systemctl daemon-reload
sudo systemctl restart arcane-manager.service
```

Do not rerun the setup script after setup: it generates a new encryption key, which can make existing manager data inaccessible.

The manager's data persists across operating-system updates.

## Updates

Update the operating system image with bootc:

```bash
sudo bootc upgrade --apply
```

To pin a specific build, switch to its versioned image tag:

```bash
sudo bootc switch --transport registry ghcr.io/bryanconradhart/single-purpose-os-arcane-manager:vYYYY.MM.DD-HHMMSS-rRUN_NUMBER
sudo systemctl reboot
```

See the [published image page](https://github.com/BryanConradHart/single-purpose-os/pkgs/container/single-purpose-os-arcane-manager) for available tags. Arcane Manager's container image updates itself through Podman's automatic update service. See the [Arcane installation guide](https://getarcane.app/docs/get-started/installation), the [Podman setup guide](https://getarcane.app/docs/podman/setup), and the [agents guide](https://getarcane.app/docs/remote/agents) for administration and remote environment setup.

The image health-checks each boot after an update and rolls back automatically if the update turns out to be broken — see [Automatic rollback after a failed update](../../README.md#automatic-rollback-after-a-failed-update). To have updates apply themselves inside a quiet window instead of running `bootc upgrade` by hand, turn on the "Automatic OS updates" scenario in the [installation customizer](https://bryanconradhart.github.io/single-purpose-os/install/arcane-manager.html); see [Automatic OS updates](../../README.md#automatic-os-updates-optional-off-by-default).
