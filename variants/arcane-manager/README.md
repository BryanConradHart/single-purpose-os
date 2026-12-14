# Single-Purpose OS (Arcane Manager)

This image turns a homelab server into an [Arcane](https://github.com/getarcaneapp/arcane) management host. It exposes the manager web interface on TCP port `3552` and connects to the host's Podman service. Access to the Podman socket allows full control of containers on the host; restrict access to trusted administrators and networks.

For rootful Podman systemd and Quadlet management, the manager runs as root in its container, mounts the host system D-Bus socket, and shares the writable `/etc/containers/systemd` directory used for installed Quadlets. Treat manager access as privileged host administration.

The image supports both **rootful and rootless** projects. The manager mounts the rootful Podman socket and, because the image also enables lingering for the `core` user (rootless user manager, `podman.socket`, and a subuid/subgid range running at boot), it mounts the rootless socket too — so Arcane can deploy and manage rootless projects headlessly with no login.

Image: `ghcr.io/bryanconradhart/single-purpose-os-arcane-manager`

## Install

Use the [installation customizer](https://bryanconradhart.github.io/single-purpose-os/install/arcane-manager.html): the paved path onto this image. It generates the install script and files that carry your host-specific configuration, and it supports both fresh bare-metal installs and `bootc switch` onto a machine already running any bootc image.

## Customization

The manager runs with no customization: its database and projects live in named volumes, and if you don't supply an encryption key, the machine generates one at first boot into `/etc/arcane/manager.env` (root-only). That generated key is only as protected as that one file, and Arcane's stored credentials are unrecoverable if it is lost, so **supplying your own key is strongly recommended**.

The [installation customizer](https://bryanconradhart.github.io/single-purpose-os/install/arcane-manager.html) builds the files for the common scenarios — supplying your own encryption key, moving projects to a host path or a share, setting the URL the manager is reached at, changing the published port, and more. Your own drop-ins sort at `20-` or higher and nothing the image generates touches them.

To customize beyond the customizer's scenarios, write drop-ins by hand following the [customization guide](../../README.md#customizing-services-with-quadlet-drop-ins) — merge rules, list resets, and env-file handling are covered there. Never copy the whole shipped unit into `/etc` to edit it: the copy blocks all future updates to the service.

If you would rather the customization live in the image itself, so every host is configured identically and nothing is reapplied per machine, build your own image on top of this one and bake it in; see [Customizing by extending an image](../../README.md#customizing-by-extending-an-image). That is the better choice when you have a registry you control.

To change the configuration later, regenerate the bundle and run its `apply.sh` again — it backs up any file it replaces and keeps anything outside the bundle untouched.

## First login

Back the encryption key up together with Arcane's data: if the key is lost, existing manager data becomes inaccessible. Never change the key once set — existing data cannot be re-encrypted.

Open the configured URL (direct access is `http://<host>:3552`) and sign in as `arcane`. Arcane generates the initial password on first start and writes it to `initial-admin-password` inside its data volume, then requires a new password at first login:

```bash
sudo podman exec arcane-manager cat /app/data/initial-admin-password
```

Restrict access to trusted administrators; use HTTPS through a reverse proxy when accessing the manager remotely.

The manager's data persists across operating-system updates.

## Updates

For updating the OS image, pinning a build, automatic OS updates, and rollback, see [Updates](../../README.md#updates). Arcane Manager's container image updates itself through Podman's automatic update service. See the [published image page](https://github.com/BryanConradHart/single-purpose-os/pkgs/container/single-purpose-os-arcane-manager) for available tags, and the [Arcane installation guide](https://getarcane.app/docs/get-started/installation), the [Podman setup guide](https://getarcane.app/docs/podman/setup), and the [agents guide](https://getarcane.app/docs/remote/agents) for administration and remote environment setup.
