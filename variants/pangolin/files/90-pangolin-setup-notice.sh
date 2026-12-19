# The Pangolin stack cannot start until it has its machine config (dashboard
# domains and the server secret), and none of it has a sensible default: the
# secret must be unique per machine. Every unit is gated on
# /etc/pangolin/config/config.yml, so an unconfigured host starts nothing.
# This notice only explains, to an interactive login, why nothing is running
# and where to build the config. It never runs anything. The stack runs
# rootless as _spos, so its status commands are user-level.
if [ -t 0 ] && [ -t 1 ] && [ ! -e /etc/pangolin/config/config.yml ]; then
  printf '\nPangolin is not configured, so its containers are not running.\n'
  printf 'Build your config at: https://bryanconradhart.github.io/single-purpose-os/install/pangolin.html\n'
  printf 'The generated files can be applied during install or on this running machine.\n'
  printf 'Once configured, the stack runs rootless as _spos: systemctl --user status services-pod\n'
fi
