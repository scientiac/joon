{
  description = "Development environment for Joon";

  # Flake inputs
  inputs.nixpkgs.url = "github:nixos/nixpkgs/nixos-unstable";

  # Flake outputs
  outputs =
    inputs:

    let
      # The systems supported for this flake
      supportedSystems = [
        "x86_64-linux" # 64-bit Intel/AMD Linux
        "aarch64-linux" # 64-bit ARM Linux
        "aarch64-darwin" # 64-bit ARM macOS
      ];

      # Helper to provide system-specific attributes
      forEachSupportedSystem =
        f:
        inputs.nixpkgs.lib.genAttrs supportedSystems (
          system:
          f {
            inherit system;
            pkgs = import inputs.nixpkgs { inherit system; };
          }
        );
    in
    {
      devShells = forEachSupportedSystem (
        { pkgs, ... }:
        {
          default = pkgs.mkShellNoCC {
            # Matches CI (.github/workflows/android.yml) and package-lock.json engines (>=22.13).
            # Includes node, npm, and npx; Joon dev runs in Expo Go without local native builds.
            packages = [ pkgs.nodejs_22 ];

            # Keep npm/Expo quiet and avoid global caches outside this folder.
            env = {
              npm_config_update_notifier = "false";
              EXPO_NO_TELEMETRY = "1";
              EXPO_NO_CACHE = "1";
            };

            # Keep npm cache, npx downloads, global prefix, config, and REPL history
            # inside the project folder so moving or deleting it leaves no clutter.
            shellHook = ''
              project_root="$PWD"
              if top="$(git rev-parse --show-toplevel 2>/dev/null)" && [ -f "$top/flake.nix" ]; then
                project_root="$top"
              fi
              cache_dir="$project_root/.cache"

              export npm_config_cache="$cache_dir/npm"
              export npm_config_prefix="$cache_dir/npm-global"
              export npm_config_userconfig="$cache_dir/npmrc"
              export NODE_REPL_HISTORY="$cache_dir/node_repl_history"
              export PATH="$npm_config_prefix/bin:$PATH"

              mkdir -p "$npm_config_cache" "$npm_config_prefix/bin"
            '';
          };
        }
      );

      formatter = forEachSupportedSystem ({ pkgs, ... }: pkgs.nixfmt-tree);
    };
}
