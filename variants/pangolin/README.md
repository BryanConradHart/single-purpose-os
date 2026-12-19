# Single-Purpose OS (Pangolin)

This image turns a homelab server or VPS into a [Pangolin](https://pangolin.net) host: the Pangolin dashboard and API, Traefik as its reverse proxy with Let's Encrypt, and Gerbil for zero-trust tunneling — the stack described in Pangolin's [Podman Quadlets (Rootless)](https://docs.pangolin.net/self-host/manual/podman-quadlets) guide.

The stack **starts automatically at boot with no login ever required**, so the machine works headless after any reboot.

Image: `ghcr.io/bryanconradhart/single-purpose-os-pangolin`

## Install

Use the [installation customizer](https://bryanconradhart.github.io/single-purpose-os/install/pangolin.html): the paved path onto this image. It generates the install script and files that carry your host-specific configuration, and it supports both fresh bare-metal installs and `bootc switch` onto a machine already running any bootc image. **Pangolin will not start until its machine config exists** — the customizer generates it, so customization is required; see [Customization](#customization).

### On a VPS

Pangolin suits a small KVM VPS (Racknerd and similar) as well as a home server. A fresh VPS is not yet a bootc machine, so read [Installing on a VPS](../../README.md#installing-on-a-vps) in the main README before you start: it covers how to get the image onto a VPS and what to have ready first.

One Pangolin-specific note: tunneling exists to avoid opening ports on a machine that isn't publicly reachable. A VPS already has a public IP, so turning tunneling off (the customizer's "Tunneling (Gerbil)" toggle) is a reasonable choice there; leaving it on is fine too and keeps Pangolin behind the zero-trust overlay.

## Customization

Pangolin reads its settings from YAML files under `/etc/pangolin/config`, which survives OS upgrades and image switches:

- `config.yml` — dashboard URL, base domain, server secret, optional SMTP email.
- `traefik/traefik_config.yml` — web entry points and the Let's Encrypt settings (your contact email goes here).
- `traefik/dynamic_config.yml` — how web traffic reaches Pangolin.

The [installation customizer](https://bryanconradhart.github.io/single-purpose-os/install/pangolin.html) writes all three from a few questions (domains and a generated server secret, plus optional toggles for your Let's Encrypt email, SMTP, and resource limits). Until that config is in place the machine stays idle instead of starting Pangolin, so an unconfigured host is safe to leave plugged in.

To customize beyond the customizer's scenarios, write drop-ins by hand following the [customization guide](../../README.md#customizing-services-with-quadlet-drop-ins). Put your own drop-ins in `/etc/containers/systemd/users/5680/` (e.g. `services.pod.d/20-custom.conf` to republish the pod's ports). Never copy the whole shipped unit into `/etc` to edit it: the copy blocks all future updates to the service.

If you would rather the customization live in the image itself, so every host is configured identically and nothing is reapplied per machine, build your own image on top of this one and bake it in; see [Customizing by extending an image](../../README.md#customizing-by-extending-an-image).

To change the configuration later, regenerate the bundle and run its `apply.sh` again; it backs up any file it replaces (timestamped `.bak`) and keeps anything outside the bundle untouched. Keep those backups private because `config.yml` holds the server secret.

### After the machine is up

The stack runs as the `_spos` service account, so inspect it with the user manager:

```bash
systemctl --user status services-pod
podman ps -a                    # pangolin, traefik, gerbil
podman logs -f pangolin
```

On first boot Pangolin prints a one-time **setup token** to its logs. Open `https://<your-dashboard-hostname>/auth/initial-setup`, paste the token, and register the first admin account. The first Let's Encrypt certificate request can take a minute; an initial certificate warning usually clears on its own.

**You do not need to open any ports.** Pangolin needs TCP `80`/`443`, plus UDP `51820` and `21820` when tunneling is on, and the image already allows them. If a port is unreachable, the cause is usually your VPS provider's own panel — check there.

### Without tunneling

Turn the "Tunneling (Gerbil)" toggle off in the customizer. Gerbil then never starts and Traefik is exposed directly.

## Updates

For updating the OS image, pinning a build, automatic OS updates, and rollback, see [Updates](../../README.md#updates). The Pangolin, Traefik, and Gerbil containers update themselves — no login required. To pin a version instead, override the `Image=` line in a drop-in. See the [published image page](https://github.com/BryanConradHart/single-purpose-os/pkgs/container/single-purpose-os-pangolin) for available tags and the [Pangolin docs](https://docs.pangolin.net) for application configuration.
