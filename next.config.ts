import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  turbopack: {
    // authfy is `npm link`ed from a sibling dir, which is outside this project.
    // Turbopack only resolves files under its root, so widen the root to the
    // parent that contains both `test/` and `authfy/`.
    root: path.resolve(".."),
  },
};

export default nextConfig;
