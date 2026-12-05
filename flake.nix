{
  description = "Dam-daman dev shell";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    # Bend 2 is not in nixpkgs. Upstream flake, pinned to the commit that installs release 2.0.40 (the v2.0.40 tag still says 2.0.39).
    bend = {
      url = "github:bendlang/bend/7ac3ae514b9b3f7caf9ba579e3a3fab012072554";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs = { nixpkgs, bend, ... }:
    let
      # nixpkgs 26.11 dropped x86_64-darwin, and its stable branch has Bun 1.3.x, so Intel Macs are not covered.
      systems = [ "aarch64-darwin" "x86_64-linux" "aarch64-linux" ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f system nixpkgs.legacyPackages.${system});
    in {
      devShells = forAllSystems (system: pkgs: {
        default = pkgs.mkShell {
          packages = [
            pkgs.bun
            pkgs.ast-grep
            bend.packages.${system}.default
          ];
          PLAYWRIGHT_BROWSERS_PATH = pkgs.playwright-driver.browsers;
        };
      });
    };
}
