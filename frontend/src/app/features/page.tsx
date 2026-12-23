"use client";

import Link from "next/link";
import { motion } from "framer-motion";
import {
  Map,
  Compass,
  Sofa,
  TreePine,
  ArrowRight,
  Cpu,
  ShieldCheck,
  Layers,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

const fadeUp = {
  hidden: { opacity: 0, y: 24 },
  visible: (i = 0) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.6, delay: i * 0.08, ease: [0.22, 1, 0.36, 1] as const },
  }),
};

const ENGINES = [
  {
    num: "01",
    code: "GAB-Gen",
    title: "Architectural Floor-Plan CAD Studio",
    desc: "Upload your survey deed to scan exact land boundaries with OpenCV + EasyOCR, synthesize UDA & Local Authority compliant multi-floor plans, edit rooms/doors/windows via drag-and-drop, and walk through in 3D.",
    icon: Map,
    href: "/features/gab-gen",
    accent: "from-cyan-500/20 to-blue-500/5 border-cyan-500/30",
    iconColor: "text-cyan-400",
    highlights: ["OpenCV + EasyOCR Deed Scanner", "UDA Gazette 2235/54 Rules", "2D ISO CAD + 3D Dollhouse", "Architect PDF Export"],
  },
  {
    num: "02",
    code: "VSAI-Rectifier",
    title: "Structural & Vastu AI Rectifier",
    desc: "Audits wall geometry, load-bearing continuity, and traditional Vastu directional alignments—automatically rectifying spatial conflicts while preserving your floor plan's architectural integrity.",
    icon: Compass,
    href: "/features/vsai-rectifier",
    accent: "from-violet-500/20 to-indigo-500/5 border-violet-500/30",
    iconColor: "text-violet-400",
    highlights: ["Vastu Directional Matrix", "Structural Wall Verification", "Non-Destructive Master JSON", "Automated Conflict Repair"],
  },
  {
    num: "03",
    code: "ESAI-Engine",
    title: "Interior Design & Ergonomic AI Studio",
    desc: "4-Layer PyTorch Spatial Transformer filtered by hardcoded Neufert human-activity clearances. Customize furniture, decor, wall paint, lighting shapes/colors, and wall plugs with 360° Day/Night walkthroughs.",
    icon: Sofa,
    href: "/features/esai-engine",
    accent: "from-amber-500/20 to-orange-500/5 border-amber-500/30",
    iconColor: "text-amber-400",
    highlights: ["4-Layer Spatial Transformer", "Neufert Activity Zones", "Drag-and-Drop Decor & Plugs", "360° Walk + Day/Night Lights"],
  },
  {
    num: "04",
    code: "ELIA-Engine",
    title: "Eco-Spatial Landscape & Solar CAD",
    desc: "Sri Lankan U-Net landscape generator bound to your exact project lot and house footprint. Enforces CEA, UDA, and Local Authority rules with live solar irradiance and rooftop Solar PV placement.",
    icon: TreePine,
    href: "/features/elia-engine",
    accent: "from-emerald-500/20 to-teal-500/5 border-emerald-500/30",
    iconColor: "text-emerald-400",
    highlights: ["Sri Lankan U-Net Model", "CEA & UDA Compliance", "Google Maps + Solar PV", "4-View Orthographic CAD + 3D"],
  },
];

export default function FeaturesPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Header Banner */}
      <section className="relative pt-28 pb-16 border-b border-white/10 overflow-hidden">
        <div
          className="absolute inset-0 opacity-[0.06] pointer-events-none"
          style={{
            backgroundImage:
              "linear-gradient(to right, #38bdf8 1px, transparent 1px), linear-gradient(to bottom, #38bdf8 1px, transparent 1px)",
            backgroundSize: "48px 48px",
          }}
        />
        <div className="container px-4 relative z-10 text-center max-w-3xl mx-auto">
          <motion.div initial="hidden" animate="visible" variants={fadeUp}>
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-cyan-400 mb-3">
              <Cpu className="w-4 h-4" /> Four Connected Spatial Studios
            </div>
            <h1 className="text-4xl md:text-5xl font-extrabold tracking-tight mb-4">
              End-to-End Architectural{" "}
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 to-emerald-400">
                Intelligence
              </span>
            </h1>
            <p className="text-sm md:text-base text-muted-foreground leading-relaxed">
              Every engine reads and updates your project&apos;s unique Vectorized Centralized Master
              JSON—delivering real-world precision from deed scan to exterior solar landscaping.
            </p>
          </motion.div>
        </div>
      </section>

      {/* Engine Cards */}
      <section className="py-20 container px-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {ENGINES.map((eng, i) => {
            const Icon = eng.icon;
            return (
              <motion.div
                key={eng.code}
                initial="hidden"
                whileInView="visible"
                viewport={{ once: true, amount: 0.15 }}
                variants={fadeUp}
                custom={i}
                whileHover={{ y: -5 }}
                className={`p-7 rounded-2xl bg-gradient-to-br ${eng.accent} border backdrop-blur-sm flex flex-col justify-between gap-6`}
              >
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <div className="w-12 h-12 rounded-xl bg-slate-950/70 border border-white/10 flex items-center justify-center">
                      <Icon className={`w-6 h-6 ${eng.iconColor}`} />
                    </div>
                    <span className="text-xs font-mono text-muted-foreground">COMPONENT {eng.num}</span>
                  </div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                    {eng.code}
                  </div>
                  <h2 className="text-2xl font-bold mb-2">{eng.title}</h2>
                  <p className="text-sm text-muted-foreground leading-relaxed mb-5">{eng.desc}</p>
                  <div className="flex flex-wrap gap-2">
                    {eng.highlights.map((h) => (
                      <Badge key={h} variant="secondary" className="text-[11px] bg-slate-950/60 border border-white/10">
                        {h}
                      </Badge>
                    ))}
                  </div>
                </div>

                <div className="pt-4 border-t border-white/10 flex items-center justify-between">
                  <span className="text-xs text-muted-foreground flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" /> Rule-Verified Output
                  </span>
                  <Link href={eng.href}>
                    <Button size="sm" className="gap-1.5">
                      Open Studio <ArrowRight className="w-3.5 h-3.5" />
                    </Button>
                  </Link>
                </div>
              </motion.div>
            );
          })}
        </div>

        {/* Bottom CTA */}
        <motion.div
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true }}
          variants={fadeUp}
          className="mt-16 p-8 rounded-2xl border border-cyan-500/30 bg-slate-950/60 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="flex items-center gap-3">
            <Layers className="w-8 h-8 text-cyan-400" />
            <div>
              <h3 className="font-bold text-lg">Start a Unified Project</h3>
              <p className="text-xs text-muted-foreground">
                Create a new project to unlock seamless flow across Components 1 through 4.
              </p>
            </div>
          </div>
          <Link href="/start">
            <Button className="bg-gradient-to-r from-cyan-500 to-blue-600 text-white gap-2">
              <Sparkles className="w-4 h-4" /> Start Project
            </Button>
          </Link>
        </motion.div>
      </section>
    </div>
  );
}
