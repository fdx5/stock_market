// Node 24. Bake the tileable, two-channel volume for the glass chamber.
import { writeFileSync } from "node:fs";
import { vaporField } from "../frontend/src/components/bubble/vaporField.ts";
const target = new URL("../frontend/public/3d/bubbles/vapor-rg128-v1.bin", import.meta.url);
writeFileSync(target, vaporField(128), { flag: "wx" });
