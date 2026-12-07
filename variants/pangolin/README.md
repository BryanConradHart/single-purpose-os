# Single-Purpose OS (Pangolin)

This image turns a homelab server or VPS into a [Pangolin](https://pangolin.net) host: the Pangolin dashboard and API, Traefik as its reverse proxy with Let's Encrypt, and Gerbil for zero-trust tunneling — exactly the stack described in Pangolin's [Podman Quadlets (Rootless)](https://docs.pangolin.net/self-host/manual/podman-quadlets) guide. The four Quadlet units are upstream's; every image-specific adaptation lives in small drop-ins beside them.

Everything runs **rootless** as the `core` user, and the stack **starts automatically at boot with no login ever required** (linger is baked into the image), so the machine works headless after any reboot.

Image: `ghcr.io/bryanconradhart/single-purpose-os-pangolin`

## Install

Use the [installation customizer](https://bryanconradhart.github.io/single-purpose-os/install/pangolin.html): the paved path onto this image. It generates the install script and files that carry your host-specific configuration, and it supports both fresh bare-metal installs and `bootc switch` onto a machine already running any bootc image. **Pangolin will not start until its machine config exists** — the customizer generates it, so customization is required; see [Customization](#customization).

### On a VPS

Pangolin is a good fit for a small KVM VPS (Racknerd and similar), but a VPS is not a bootc machine yet, and `bootc switch` cannot convert one — it only re-points a system that already runs a bootc image. See [Installing on a VPS](../../README.md#installing-on-a-vps) in the main README for the options and the risks of each; the short version is to have the provider mount a live ISO and do a fresh install, and to keep the VNC console open through the first boot.

Two things to note on a VPS specifically:

- **Ports.** At this tier there is usually no provider firewall, and the image already ships the rules for Pangolin's ports, so there is nothing to configure — see [After the machine is up](#after-the-machine-is-up). Open the ports in your provider's panel only if it turns out to filter them.
- **Tunneling on a VPS.** Gerbil is what makes public ports unnecessary, but a VPS already has a public IP, so turning tunneling off (the customizer's checkbox) and exposing Traefik directly is a reasonable choice there; leaving it on is fine too and hides Pangolin behind the zero-trust overlay.

## Customization

Pangolin reads its settings from YAML files under `/etc/pangolin/config` (this location survives OS upgrades and image switches):

- `config.yml` — dashboard URL, base domain, server secret, optional SMTP email.
- `traefik/traefik_config.yml` — Traefik entry points, the Let's Encrypt resolver (your ACME contact email goes here), and the Badger plugin.
- `traefik/dynamic_config.yml` — the routers that send dashboard, API, and WebSocket traffic to Pangolin.

The [installation customizer](https://bryanconradhart.github.io/single-purpose-os/install/pangolin.html) writes all three from a few questions (domains, a generated server secret, your Let's Encrypt email), and also covers turning tunneling off, SMTP, and resource limits. Once `/etc/pangolin/config/config.yml` exists, the whole stack starts on boot: every shipped unit is gated on that file, so an unconfigured host simply stays idle instead of crash-looping.

To customize beyond the customizer's scenarios, write drop-ins by hand following the [customization guide](../../README.md#customizing-services-with-quadlet-drop-ins) — merge rules, list resets, and env-file handling are covered there. The shipped units and their `10-image.conf` drop-ins live in `/usr/share/containers/systemd/users/1000/`; put your own drop-ins in `/etc/containers/systemd/users/1000/` (e.g. `services.pod.d/20-custom.conf` to republish the pod's ports). Never copy the whole shipped unit into `/etc` to edit it: the copy blocks all future updates to the service.

If you would rather the customization live in the image itself, so every host is configured identically and nothing is reapplied per machine, build your own image on top of this one and bake it in; see [Customizing by extending an image](../../README.md#customizing-by-extending-an-image).

To change the configuration later, regenerate the bundle and run its `apply.sh` again; it backs up any file it replaces (timestamped `.bak`) and keeps anything outside the bundle untouched. Keep those backups private because `config.yml` holds the server secret.

### After the machine is up

The stack runs as the `core` user, so inspect it with the user manager:

```bash
systemctl --user status services-pod
podman ps -a                    # pangolin, traefik, gerbil
podman logs -f pangolin
```

On first boot Pangolin prints a one-time **setup token** to its logs. Open `https://<your-dashboard-hostname>/auth/initial-setup`, paste the token, and register the first admin account. The first Let's Encrypt certificate request can take a minute; an initial certificate warning usually clears on its own.

**You do not need to open any ports yourself.** The image ships firewall rules for the ports Pangolin needs (TCP `80`/`443`, plus UDP `51820` and `21820` for tunneling), so they are reachable whether the host firewall is off (the default) or you enable it later. The only exceptions are a provider that filters ports for you — check your provider's panel if a port is unreachable — or a custom firewalld zone you set up by hand, in which case add the `pangolin` service to it.

### Without tunneling

Turn the "Tunneling off" checkbox on in the customizer. It drops the `gerbil` block from `config.yml` and installs a drop-in that makes the Gerbil unit skip at boot; Traefik is then exposed directly.

## Updates

For updating the OS image, pinning a build, automatic OS updates, and rollback, see [Updates](../../README.md#updates). Container images update on their own: `pangolin` and `gerbil` track `latest` with `AutoUpdate=registry`, and a baked-in user-level `podman-auto-update.timer` restarts the services when a new image digest appears — no login required. To pin versions instead, override the `Image=` lines in a drop-in. See the [published image page](https://github.com/BryanConradHart/single-purpose-os/pkgs/container/single-purpose-os-pangolin) for available tags and the [Pangolin docs](https://docs.pangolin.net) for application configuration.
