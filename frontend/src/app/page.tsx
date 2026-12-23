"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { motion, useScroll, useSpring } from "framer-motion";
import {
  ArrowRight,
  Map,
  Compass,
  Sofa,
  TreePine,
  Sparkles,
  Layers,
  ShieldCheck,
  Cpu,
  ImageIcon,
  Sun,
} from "lucide-react";
import { galleryApi } from "@/lib/api/gallery";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

const ArchitecturalScene = dynamic(
  () => import("@/components/visualization/ArchitecturalScene"),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-full min-h-[420px] flex flex-col items-center justify-center bg-slate-950/60 border border-white/10 rounded-2xl gap-3">
        <div className="w-8 h-8 rounded-full border-2 border-cyan-400 border-t-transparent animate-spin" />
        <span className="text-xs font-mono text-slate-400">Initializing 3D Spatial Studio...</span>
      </div>
    ),
  }
);

const fadeUp = {
  hidden: { opacity: 0, y: 28 },
  visible: (i = 0) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.65, delay: i * 0.1, ease: [0.22, 1, 0.36, 1] as const },
  }),
};

const ENGINES = [
  {
    num: "01",
    code: "GAB-Gen",
    title: "Architectural Floor-Plan CAD Studio",
    desc: "Precision OpenCV + EasyOCR deed boundary scanning, UDA Gazette & Local Authority compliance, neural floor-plan synthesis, and interactive 2D/3D CAD editing.",
    icon: Map,
    href: "/features/gab-gen",
    accent: "from-cyan-500/20 to-blue-500/5 border-cyan-500/30",
    iconColor: "text-cyan-400",
    tags: ["Deed OCR", "UDA Rules", "2D/3D CAD"],
  },
  {
    num: "02",
    code: "VSAI-Rectifier",
    title: "Structural & Vastu AI Rectifier",
    desc: "Evaluates and rectifies spatial geometry against structural integrity and traditional Vastu directional alignments without breaking room proportions.",
    icon: Compass,
    href: "/features/vsai-rectifier",
    accent: "from-violet-500/20 to-indigo-500/5 border-violet-500/30",
    iconColor: "text-violet-400",
    tags: ["Vastu Alignment", "Structural Audit", "Auto-Rectify"],
  },
  {
    num: "03",
    code: "ESAI-Engine",
    title: "Interior Design & Ergonomic AI Studio",
    desc: "4-Layer Spatial Transformer + hardcoded Neufert human-activity clearances, drag-and-drop decor, wall plugs, custom lighting, and 360° Day/Night walkthroughs.",
    icon: Sofa,
    href: "/features/esai-engine",
    accent: "from-amber-500/20 to-orange-500/5 border-amber-500/30",
    iconColor: "text-amber-400",
    tags: ["Neufert Rules", "360° Walk", "Day/Night Lights"],
  },
  {
    num: "04",
    code: "ELIA-Engine",
    title: "Eco-Spatial Landscape & Solar CAD",
    desc: "Sri Lankan U-Net landscape synthesis, CEA/UDA environmental rules, live solar irradiance mapping, rooftop Solar PV placement, and 2D/3D exterior views.",
    icon: TreePine,
    href: "/features/elia-engine",
    accent: "from-emerald-500/20 to-teal-500/5 border-emerald-500/30",
    iconColor: "text-emerald-400",
    tags: ["Solar PV", "CEA & UDA", "4-View CAD"],
  },
];

export default function HomePage() {
  const [featuredProjects, setFeaturedProjects] = useState<any[]>([]);
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, { stiffness: 120, damping: 24, restDelta: 0.001 });

  useEffect(() => {
    galleryApi
      .getPublicProjects()
      .then((data) => {
        const items = data.items || data;
        const featured = Array.isArray(items) ? items.filter((p: any) => p.featured).slice(0, 3) : [];
        setFeaturedProjects(featured);
      })
      .catch(() => {});
  }, []);

  return (
    <div className="flex flex-col min-h-screen bg-background text-foreground selection:bg-cyan-500/30">
      {/* Smooth Scroll Progress Indicator */}
      <motion.div
        style={{ scaleX }}
        className="fixed top-0 left-0 right-0 h-[3px] bg-gradient-to-r from-cyan-400 via-blue-500 to-emerald-400 origin-left z-50"
      />

      {/* SECTION A — MODERN ARCHITECTURAL HERO */}
      <section className="relative pt-28 pb-20 md:pt-36 md:pb-28 overflow-hidden border-b border-white/10">
        {/* Subtle Architectural Blueprint Grid + Ambient Glows */}
        <div
          className="absolute inset-0 opacity-[0.07] pointer-events-none"
          style={{
            backgroundImage:
              "linear-gradient(to right, #38bdf8 1px, transparent 1px), linear-gradient(to bottom, #38bdf8 1px, transparent 1px)",
            backgroundSize: "48px 48px",
          }}
        />
        <div className="absolute -top-24 right-0 w-[520px] h-[520px] bg-cyan-500/15 rounded-full blur-[120px] pointer-events-none" />
        <div className="absolute bottom-0 -left-24 w-[420px] h-[420px] bg-indigo-500/15 rounded-full blur-[120px] pointer-events-none" />

        <div className="container px-4 relative z-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <motion.div
              initial="hidden"
              animate="visible"
              className="lg:col-span-6 space-y-6"
            >
              <motion.h1
                variants={fadeUp}
                custom={0}
                className="text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight leading-[1.08]"
              >
                From Land Geometry to{" "}
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 via-blue-400 to-emerald-400">
                  Intelligent
                </span>{" "}
                Living Spaces.
              </motion.h1>

              <motion.p
                variants={fadeUp}
                custom={1}
                className="text-base sm:text-lg text-muted-foreground max-w-xl leading-relaxed"
              >
                An end-to-end architectural AI studio that turns your survey deed into UDA-compliant
                floor plans, rectified structures, Neufert-ergonomic interiors, and solar-optimized
                landscapes — all synchronized through one Centralized Master JSON.
              </motion.p>

              <motion.div variants={fadeUp} custom={2} className="flex flex-wrap gap-3 pt-2">
                <Link href="/start">
                  <Button
                    size="lg"
                    className="h-12 px-7 text-sm font-semibold bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white shadow-lg shadow-cyan-500/20"
                  >
                    Start a Project <ArrowRight className="ml-2 w-4 h-4" />
                  </Button>
                </Link>
                <Link href="/features">
                  <Button
                    size="lg"
                    variant="outline"
                    className="h-12 px-7 text-sm font-semibold border-white/15 bg-white/5 hover:bg-white/10"
                  >
                    Explore All Engines
                  </Button>
                </Link>
              </motion.div>

              <motion.div
                variants={fadeUp}
                custom={3}
                className="grid grid-cols-3 gap-4 pt-6 border-t border-white/10 max-w-lg"
              >
                {[
                  { label: "Spatial Engines", value: "4 AI Modules" },
                  { label: "Regulatory Core", value: "UDA & Neufert" },
                  { label: "Live Preview", value: "2D CAD + 3D" },
                ].map((stat, idx) => (
                  <div key={idx}>
                    <div className="text-lg font-bold text-foreground">{stat.value}</div>
                    <div className="text-[11px] text-muted-foreground">{stat.label}</div>
                  </div>
                ))}
              </motion.div>
            </motion.div>

            {/* Interactive 3D Hero Viewport */}
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
              className="lg:col-span-6 relative h-[420px] lg:h-[540px] w-full rounded-2xl border border-white/15 bg-slate-950/50 overflow-hidden shadow-2xl shadow-cyan-950/30"
            >
              <ArchitecturalScene />
              <div className="absolute bottom-4 left-4 right-4 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
                <div className="px-3 py-1.5 rounded-full bg-slate-950/80 backdrop-blur-md border border-white/15 text-[11px] text-cyan-300 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5" /> UDA &amp; Neufert Verified
                </div>
                <div className="px-3 py-1.5 rounded-full bg-slate-950/80 backdrop-blur-md border border-white/15 text-[11px] text-emerald-300 flex items-center gap-1.5">
                  <Sun className="w-3.5 h-3.5" /> 3D Real-Time Walkthrough
                </div>
              </div>
            </motion.div>
          </div>
        </div>
      </section>

      {/* SECTION B — CONNECTED WORKFLOW PIPELINE */}
      <section className="py-24 relative border-b border-white/10 bg-slate-950/30">
        <div className="container px-4">
          <motion.div
            initial="hidden"
            whileInView="visible"
            viewport={{ once: true, amount: 0.25 }}
            variants={fadeUp}
            className="text-center max-w-2xl mx-auto mb-16"
          >
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-cyan-400 mb-3">
              <Layers className="w-4 h-4" /> Unified Spatial Pipeline
            </div>
            <h2 className="text-3xl md:text-4xl font-bold tracking-tight mb-4">
              One Project. Four Specialized AI Engines.
            </h2>
            <p className="text-sm md:text-base text-muted-foreground">
              Every project maintains a single Vectorized Centralized Master JSON that evolves
              non-destructively from land boundary extraction to exterior landscaping.
            </p>
          </motion.div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
            {[
              {
                step: "01",
                title: "Scan & Generate",
                desc: "Extract exact deed boundaries via OpenCV + EasyOCR and synthesize UDA-compliant floor plans.",
              },
              {
                step: "02",
                title: "Rectify & Align",
                desc: "Audit structural walls and Vastu directional zones with automated geometric rectification.",
              },
              {
                step: "03",
                title: "Furnish & Walk",
                desc: "Optimize interiors with Neufert clearances, custom lighting, wall plugs, and 360° walkthroughs.",
              },
              {
                step: "04",
                title: "Landscape & Solar",
                desc: "Design climate-matched gardens, CEA/UDA setbacks, and rooftop Solar PV arrays.",
              },
            ].map((item, i) => (
              <motion.div
                key={item.step}
                initial="hidden"
                whileInView="visible"
                viewport={{ once: true, amount: 0.2 }}
                variants={fadeUp}
                custom={i}
                whileHover={{ y: -6 }}
                className="relative p-6 rounded-2xl bg-card/60 backdrop-blur-sm border border-white/10 hover:border-cyan-500/40 transition-colors overflow-hidden group"
              >
                <span className="text-6xl font-black text-white/[0.04] group-hover:text-cyan-400/10 transition-colors absolute -right-1 -top-2 select-none">
                  {item.step}
                </span>
                <div className="text-xs font-mono font-bold text-cyan-400 mb-2">STAGE {item.step}</div>
                <h3 className="text-lg font-semibold mb-2">{item.title}</h3>
                <p className="text-xs text-muted-foreground leading-relaxed">{item.desc}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* SECTION C — FOUR SPATIAL ENGINES BENTO GRID */}
      <section className="py-24 container px-4">
        <motion.div
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, amount: 0.2 }}
          variants={fadeUp}
          className="text-center max-w-2xl mx-auto mb-16"
        >
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-blue-400 mb-3">
            <Cpu className="w-4 h-4" /> Deep Neural + Rule-Verified Core
          </div>
          <h2 className="text-3xl md:text-4xl font-bold tracking-tight mb-4">
            Built to Replace Guesswork with Precision
          </h2>
          <p className="text-sm md:text-base text-muted-foreground">
            Explore each architectural studio powered by trained neural networks and deterministic
            engineering rules.
          </p>
        </motion.div>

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
              >
                <Link href={eng.href} className="block h-full">
                  <div
                    className={`h-full p-7 rounded-2xl bg-gradient-to-br ${eng.accent} border backdrop-blur-sm hover:shadow-xl hover:shadow-cyan-950/30 transition-all flex flex-col justify-between gap-6`}
                  >
                    <div>
                      <div className="flex items-center justify-between mb-4">
                        <div className="w-12 h-12 rounded-xl bg-slate-950/70 border border-white/10 flex items-center justify-center">
                          <Icon className={`w-6 h-6 ${eng.iconColor}`} />
                        </div>
                        <span className="text-xs font-mono text-muted-foreground">
                          COMPONENT {eng.num}
                        </span>
                      </div>
                      <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                        {eng.code}
                      </div>
                      <h3 className="text-xl font-bold mb-2 text-foreground">{eng.title}</h3>
                      <p className="text-sm text-muted-foreground leading-relaxed">{eng.desc}</p>
                    </div>

                    <div className="flex items-center justify-between pt-4 border-t border-white/10">
                      <div className="flex flex-wrap gap-1.5">
                        {eng.tags.map((t) => (
                          <Badge
                            key={t}
                            variant="secondary"
                            className="text-[10px] bg-slate-950/60 border border-white/10"
                          >
                            {t}
                          </Badge>
                        ))}
                      </div>
                      <span className="text-xs font-semibold text-foreground inline-flex items-center gap-1 group-hover:translate-x-1 transition-transform">
                        Open Studio <ArrowRight className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </div>
                </Link>
              </motion.div>
            );
          })}
        </div>
      </section>

      {/* SECTION D — FEATURED GALLERY (IF AVAILABLE) */}
      {featuredProjects.length > 0 && (
        <section className="py-20 border-t border-white/10 bg-slate-950/30">
          <div className="container px-4">
            <motion.div
              initial="hidden"
              whileInView="visible"
              viewport={{ once: true, amount: 0.2 }}
              variants={fadeUp}
              className="flex flex-wrap items-end justify-between gap-4 mb-10"
            >
              <div>
                <h2 className="text-2xl md:text-3xl font-bold tracking-tight">Featured Blueprints</h2>
                <p className="text-sm text-muted-foreground mt-1">
                  Recent residential designs synthesized across our spatial pipeline.
                </p>
              </div>
              <Link href="/gallery">
                <Button variant="outline" size="sm" className="border-white/15">
                  View Full Gallery <ArrowRight className="ml-1.5 w-3.5 h-3.5" />
                </Button>
              </Link>
            </motion.div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {featuredProjects.map((project: any, idx: number) => (
                <motion.div
                  key={project.id || idx}
                  initial="hidden"
                  whileInView="visible"
                  viewport={{ once: true, amount: 0.2 }}
                  variants={fadeUp}
                  custom={idx}
                  whileHover={{ y: -4 }}
                  className="rounded-2xl border border-white/10 bg-card/60 overflow-hidden"
                >
                  <div className="h-44 bg-slate-900 flex items-center justify-center border-b border-white/10">
                    {project.thumbnail_url ? (
                      <img
                        src={project.thumbnail_url}
                        alt={project.title || "Project"}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <ImageIcon className="w-10 h-10 text-slate-600" />
                    )}
                  </div>
                  <div className="p-5">
                    <h3 className="font-semibold text-base mb-1">
                      {project.title || project.project_name || "Residential Project"}
                    </h3>
                    <p className="text-xs text-muted-foreground line-clamp-2">
                      {project.description || "UDA-compliant architectural blueprint & 3D spatial model."}
                    </p>
                  </div>
                </motion.div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* SECTION E — FINAL CTA */}
      <section className="py-24 container px-4">
        <motion.div
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, amount: 0.25 }}
          variants={fadeUp}
          className="relative rounded-3xl border border-cyan-500/30 bg-gradient-to-br from-cyan-500/15 via-slate-950 to-blue-600/15 p-10 md:p-16 text-center overflow-hidden"
        >
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-cyan-500/10 border border-cyan-500/30 text-xs font-medium text-cyan-300 mb-5">
            <Sparkles className="w-3.5 h-3.5" /> Ready to Design Your Site?
          </div>
          <h2 className="text-3xl md:text-5xl font-extrabold tracking-tight mb-4">
            Start Your Architectural Project Today
          </h2>
          <p className="text-sm md:text-base text-muted-foreground max-w-xl mx-auto mb-8">
            Upload your survey deed, configure your room program, and walk through your custom
            3D home in minutes.
          </p>
          <Link href="/start">
            <Button
              size="lg"
              className="h-12 px-8 text-sm font-semibold bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white shadow-lg shadow-cyan-500/25"
            >
              Launch Project Studio <ArrowRight className="ml-2 w-4 h-4" />
            </Button>
          </Link>
        </motion.div>
      </section>
    </div>
  );
}
