import { access, cp } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import { defineConfig, type Plugin } from "vite";
import uni from "@dcloudio/vite-plugin-uni";

function bundledAppRoom(): Plugin {
  const source = resolve(__dirname, "hybrid/html/room");
  const runtimeDirectories = new Set(["assets", "characters", "vendor"]);
  return {
    name: "word-quest-app-room",
    apply: "build",
    async writeBundle() {
      if (!["app", "app-plus"].includes(process.env.UNI_PLATFORM || "")) return;
      const output = process.env.UNI_OUTPUT_DIR;
      if (!output) throw new Error("小屋构建缺少 App 输出目录");
      const target = resolve(output, "hybrid/html/room");
      await access(resolve(source, "index.html"));
      await cp(source, target, {
        recursive: true,
        filter(path) {
          const parts = relative(source, path).split(sep);
          const [first] = parts;
          return !first || runtimeDirectories.has(first) ||
            (parts.length === 1 && (first === "index.html" ||
              (first !== "serve-demo.mjs" && /\.(?:js|mjs|css)$/.test(first))));
        },
      });
      await access(resolve(target, "bootstrap-app.js"));
    },
  };
}

export default defineConfig({
  plugins: [uni(), bundledAppRoom()],
});
