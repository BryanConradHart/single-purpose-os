# The Arcane agent cannot start until it has its enrollment token and the
# manager URL, and neither has a sensible default: the token only exists after
# you add this environment in Arcane Manager. The service is gated on
# /etc/arcane/agent.env, so it stays stopped until you supply that file. This
# notice only explains, to an interactive login, why the service is stopped and
# where to build the config. It never runs anything.
if [ -t 0 ] && [ -t 1 ] && [ ! -e /etc/arcane/agent.env ]; then
  printf '\nArcane Agent is not enrolled, so its service is not running.\n'
  printf 'Add this environment in Arcane Manager to get a token, then build your\n'
  printf 'config at: https://bryanconradhart.github.io/single-purpose-os/install/arcane-agent.html\n'
  printf 'The generated files can be applied during install or on this running machine.\n'
fi
