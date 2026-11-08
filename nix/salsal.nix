# salsal: the file-backed agent and its REPL in a terminal, packaged hermetically.
#
# pnpm deps are fetched offline from pnpm-lock.yaml, opentui's native renderer
# included, and bun runs apps/cli's .ts sources directly (no build step).
# opentui needs a newer bun than the stable channel carries, so the caller
# passes one in. Bump `pnpmDeps.hash` whenever pnpm-lock.yaml changes.
{
  stdenv,
  nodejs,
  pnpm,
  bun,
  makeWrapper,
  # Repo root.
  src,
}:
stdenv.mkDerivation (finalAttrs: {
  pname = "salsal";
  version = "0.0.0";

  inherit src;

  nativeBuildInputs = [
    nodejs
    pnpm.configHook
    makeWrapper
  ];

  pnpmDeps = pnpm.fetchDeps {
    inherit (finalAttrs) pname version src;
    fetcherVersion = 2;
    hash = "";
  };

  dontBuild = true;

  installPhase = ''
    runHook preInstall

    mkdir -p "$out/libexec/salsal"
    cp -r . "$out/libexec/salsal/"

    makeWrapper ${bun}/bin/bun "$out/bin/salsal" \
      --add-flags "$out/libexec/salsal/apps/cli/src/main.ts"

    runHook postInstall
  '';

  meta.mainProgram = "salsal";
})
