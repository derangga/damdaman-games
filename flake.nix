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

      # Must equal LEAN_VERSION in the pinned Bend. Bend does not check the version of a kernel passed in BENDTT.
      leanVersion = "4.34.0";
      leanArchives = {
        aarch64-darwin = { target = "darwin_aarch64"; sha256 = "69f263fa6e21bbc2466bbfb1affcd92479ee2714c883a07de548e099a5922932"; };
        x86_64-linux = { target = "linux"; sha256 = "caaa98356098c85dc0fcbbd28e1ec66f39eb6551829972b752ff20e1286b646b"; };
        aarch64-linux = { target = "linux_aarch64"; sha256 = "40b04fdb7fb849d3c80e10c3bbeebc7b7354b6d3f07450b9168c2149b40d2a82"; };
      };

      # The proof kernel behind `bend --verdict`. Without it Bend builds one into ~/.bend with a Lean it expects to find installed.
      bendttFor = system: pkgs:
        let archive = leanArchives.${system}; in
        pkgs.stdenv.mkDerivation {
          pname = "bendtt";
          version = leanVersion;
          src = pkgs.fetchurl {
            url = "https://github.com/leanprover/lean4/releases/download/v${leanVersion}/lean-${leanVersion}-${archive.target}.tar.zst";
            inherit (archive) sha256;
          };
          nativeBuildInputs = [ pkgs.zstd ]
            ++ pkgs.lib.optional pkgs.stdenv.hostPlatform.isLinux pkgs.autoPatchelfHook;
          buildInputs = pkgs.lib.optional pkgs.stdenv.hostPlatform.isLinux pkgs.stdenv.cc.cc.lib;
          dontConfigure = true;
          # The unpacked Lean toolchain has to run on NixOS-style paths before it can compile anything.
          preBuild = pkgs.lib.optionalString pkgs.stdenv.hostPlatform.isLinux "autoPatchelf bin lib";
          buildPhase = ''
            runHook preBuild
            cp ${bend.packages.${system}.default}/libexec/bend/bend2/bendtt.lean .
            ./bin/lean -c bendtt.c bendtt.lean
            ./bin/leanc -O3 -DNDEBUG bendtt.c -o bendtt
            runHook postBuild
          '';
          installPhase = "install -Dm755 bendtt $out/bin/bendtt";
        };
    in {
      devShells = forAllSystems (system: pkgs: {
        default = pkgs.mkShell {
          packages = [
            pkgs.bun
            pkgs.ast-grep
            bend.packages.${system}.default
          ];
          PLAYWRIGHT_BROWSERS_PATH = pkgs.playwright-driver.browsers;
          BENDTT = "${bendttFor system pkgs}/bin/bendtt";
        };
      });
    };
}
