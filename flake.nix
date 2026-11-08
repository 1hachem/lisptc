{
  inputs = {
    nixpkgs.url = "github:nixos/nixpkgs/nixos-25.11";
    # 25.11's wrangler fails on Hydra, so it is absent from cache.nixos.org and
    # every shell would build the whole workers-sdk monorepo from source.
    nixpkgs-unstable.url = "github:nixos/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
    chrome-agent.url = "github:1hachem/chrome-agent";
    agents.url = "github:numtide/llm-agents.nix/32b0d7443782bdeacea2bed59ef66d522b8a2097";
  };

  outputs = {
    nixpkgs,
    nixpkgs-unstable,
    flake-utils,
    chrome-agent,
    agents,
    ...
  }:
    flake-utils.lib.eachDefaultSystem (system: let
      pkgs = nixpkgs.legacyPackages.${system};
      unstable = nixpkgs-unstable.legacyPackages.${system};

      # Hermetic topiary grammar/config, independent of the working tree.
      topiaryConfig = pkgs.callPackage ./nix/topiary-config.nix {
        grammarSrc = ./packages/tree-sitter;
      };

      # Hermetic packages for `nix run .#…`, CI, and distribution; scoped src.
      ptcfmt = pkgs.callPackage ./nix/ptcfmt.nix {
        inherit (topiaryConfig) languagesNcl;
        src = ./.topiary/queries/lisptc.scm;
      };
      ptcrepl = pkgs.callPackage ./nix/ptcrepl.nix {
        src = ./.;
        pnpm = pkgs.pnpm_10;
      };
      salsal = pkgs.callPackage ./nix/salsal.nix {
        src = ./.;
        pnpm = pkgs.pnpm_10;
        inherit (unstable) bun;
      };
      r2mount = pkgs.callPackage ./nix/r2mount.nix {};

      # Dev-shell tools: run straight from the working tree, reflecting live edits.
      ptcrepl-dev = pkgs.writeShellScriptBin "ptcrepl" ''
        root=$(${pkgs.git}/bin/git rev-parse --show-toplevel)
        exec ${pkgs.nodejs}/bin/node --no-warnings --experimental-transform-types \
          "$root/packages/interpreter/src/lisp.ts" "$@"
      '';
      salsal-dev = pkgs.writeShellScriptBin "salsal" ''
        root=$(${pkgs.git}/bin/git rev-parse --show-toplevel)
        exec ${unstable.bun}/bin/bun "$root/apps/cli/src/main.ts" "$@"
      '';
      ptcfmt-dev = pkgs.writeShellScriptBin "ptcfmt" ''
        root=$(${pkgs.git}/bin/git rev-parse --show-toplevel)
        export TOPIARY_CONFIG_FILE=${topiaryConfig.languagesNcl}
        export TOPIARY_LANGUAGE_DIR="$root/.topiary/queries"
        if [ "$#" -eq 0 ]; then
          exec ${pkgs.topiary}/bin/topiary format --language lisptc
        fi
        exec ${pkgs.topiary}/bin/topiary format "$@"
      '';
    in {
      packages.ptcfmt = ptcfmt;
      packages.ptcrepl = ptcrepl;
      packages.salsal = salsal;
      packages.r2mount = r2mount;

      checks.ptcfmt = pkgs.callPackage ./nix/tests/ptcfmt-check.nix {
        src = ./.;
        inherit ptcfmt;
      };

      apps.ptcfmt =
        flake-utils.lib.mkApp {drv = ptcfmt;}
        // {meta.description = "Topiary-based formatter for Lisptc (.ptc) source files";};
      apps.ptcrepl =
        flake-utils.lib.mkApp {drv = ptcrepl;}
        // {meta.description = "Lisptc interpreter REPL";};
      apps.salsal =
        flake-utils.lib.mkApp {drv = salsal;}
        // {meta.description = "The agent and its REPL in a terminal, every store a file in a local project";};
      apps.r2mount =
        flake-utils.lib.mkApp {drv = r2mount;}
        // {meta.description = "Mount the project's Cloudflare R2 bucket under the working tree";};

      devShells.default = pkgs.mkShell {
        packages = with pkgs; [
          pnpm
          nodejs
          go-task
          infisical
          git
          # `magick`, for `pnpm --filter app favicon`: the tab icon is generated
          # from the bot engine and rasterised into a .ico. Only that script needs
          # it — the icon is checked in, so no build or test does.
          imagemagick
          ptcrepl-dev
          ptcfmt-dev
          salsal-dev
          unstable.bun
          r2mount
          unstable.wrangler
          chrome-agent.packages.${system}.default
          agents.packages.${system}.claude-code
          agents.packages.${system}.hunk
          playwright-driver.browsers
          kubectl
          (wrapHelm kubernetes-helm {plugins = [kubernetes-helmPlugins.helm-diff];})
          helmfile
          yq-go
          k9s
          tilt
          unstable.spec-kit
          git-town
        ];

        # Use the Nix browsers instead of downloaded ones; skip host-dep validation.
        PLAYWRIGHT_BROWSERS_PATH = "${pkgs.playwright-driver.browsers}";
        PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "true";
        ELECTRON_OVERRIDE_DIST_PATH = "${unstable.electron}/bin";

        # Vitest defaults to one worker per core, per package, and turbo runs
        # several packages at once, which starves a laptop. CI does not enter
        # this shell, so it keeps full parallelism.
        VITEST_MAX_FORKS = "2";
        VITEST_MAX_THREADS = "2";

        shellHook = ''
          export PLAYWRIGHT_MCP_EXECUTABLE="$(echo "$PLAYWRIGHT_BROWSERS_PATH"/chromium-*/chrome-linux/chrome)"
          export PLAYWRIGHT_MCP_EXECUTABLE_PATH="$PLAYWRIGHT_MCP_EXECUTABLE"
          export CHROME_AGENT_CHROME="$PLAYWRIGHT_MCP_EXECUTABLE"
        '';
      };
    })
    // {
      nixosModules.k3s-cluster = import ./nix/k3s-cluster.nix;
    };
}
