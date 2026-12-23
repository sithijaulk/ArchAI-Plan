"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Building2, FileText, GraduationCap, Users, Download } from "lucide-react";
import { aboutApi, TeamMember } from "@/lib/api/about";

type Document = {
  id: string;
  title: string;
  description?: string;
  original_filename: string;
  file_url: string;
};

const fadeUp = {
  hidden: { opacity: 0, y: 24 },
  visible: (i = 0) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.55, delay: i * 0.08, ease: [0.22, 1, 0.36, 1] as const },
  }),
};

export default function AboutPage() {
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [documents, setDocuments] = useState<Document[]>([]);

  useEffect(() => {
    aboutApi
      .getContent()
      .then((content) => {
        setMembers(content.members || []);
        setDocuments(content.documents || []);
      })
      .catch(() => undefined);
  }, []);

  const supervisors = members.filter(
    (m) => m.category === "supervisor" || m.category === "co_supervisor"
  );
  const teamMembers = members.filter((m) => m.category === "member" || !m.category);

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
              <Building2 className="w-4 h-4" /> About ArchAI-Plan
            </div>
            <h1 className="text-4xl md:text-5xl font-extrabold tracking-tight mb-4">
              Computational{" "}
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 to-emerald-400">
                Architecture
              </span>{" "}
              Research
            </h1>
            <p className="text-sm md:text-base text-muted-foreground leading-relaxed">
              A multi-agent spatial intelligence platform transforming raw land geometry into
              structurally sound, culturally aligned, and ergonomically optimized living spaces.
            </p>
          </motion.div>
        </div>
      </section>

      <div className="container px-4 py-16 max-w-5xl mx-auto space-y-16">
        {/* Research Vision / Problem / Approach */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {[
            {
              title: "Research Vision",
              text: "ArchAI-Plan represents a paradigm shift in how computational architecture approaches residential design. By treating architectural planning not as a single generative act, but as a multi-agent negotiation of space, we produce structurally sound, culturally aware, and ergonomically optimized living spaces.",
            },
            {
              title: "The Problem",
              text: "Current generative AI models in architecture often focus on pixel-based rendering rather than structured, vectorized spatial relationships. This results in visually appealing but fundamentally unbuildable designs that ignore site constraints, structural realities, cultural requirements, and human ergonomics.",
            },
            {
              title: "Our Approach",
              text: "We propose a sequential, state-driven multi-agent architecture. By separating spatial reasoning into specialized domains, each agent focuses on optimizing specific constraints without destroying the underlying architectural logic.",
            },
          ].map((sec, idx) => (
            <motion.section
              key={sec.title}
              initial="hidden"
              whileInView="visible"
              viewport={{ once: true }}
              variants={fadeUp}
              custom={idx}
              className="p-6 rounded-2xl bg-card/60 border border-white/10 hover:border-cyan-500/30 transition-colors"
            >
              <h2 className="text-lg font-bold text-cyan-400 mb-3">{sec.title}</h2>
              <p className="text-xs text-muted-foreground leading-relaxed">{sec.text}</p>
            </motion.section>
          ))}
        </div>

        {/* Four Research Components */}
        <motion.section
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true }}
          variants={fadeUp}
        >
          <h2 className="text-2xl font-bold mb-6">Four Research Components</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {[
              [
                "GAB-Gen",
                "Focuses on boundary interpretation, setback compliance, and initial floorplate generation based on raw land data.",
              ],
              [
                "VSAI-Rectifier",
                "Applies complex geometric constraints rooted in structural and cultural norms to adjust spatial topology.",
              ],
              [
                "ESAI-Engine",
                "Models human movement and functional clearances for interior asset layout optimization.",
              ],
              [
                "ELIA-Engine",
                "Evaluates exterior microclimates, access paths, solar irradiance, and shading to deploy responsive landscape strategies.",
              ],
            ].map(([title, description], index) => (
              <div
                key={title}
                className="p-6 rounded-2xl bg-card/60 border border-white/10 hover:border-cyan-500/40 transition-colors"
              >
                <div className="text-xs font-mono text-cyan-400 mb-1">COMPONENT 0{index + 1}</div>
                <h3 className="font-bold text-lg mb-2">{title}</h3>
                <p className="text-sm text-muted-foreground leading-relaxed">{description}</p>
              </div>
            ))}
          </div>
        </motion.section>

        {/* Supervision Section */}
        {supervisors.length > 0 && (
          <motion.section
            initial="hidden"
            whileInView="visible"
            viewport={{ once: true }}
            variants={fadeUp}
          >
            <div className="flex items-center gap-2.5 mb-6">
              <GraduationCap className="w-6 h-6 text-cyan-400" />
              <h2 className="text-2xl font-bold">Project Supervision &amp; Guidance</h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              {supervisors.map((person) => (
                <article
                  key={person.id}
                  className="bg-card/60 border border-white/10 rounded-2xl p-5 flex gap-4 hover:border-cyan-500/40 transition-colors"
                >
                  <div className="w-20 h-20 shrink-0 rounded-full overflow-hidden bg-slate-900 border border-white/15 flex items-center justify-center">
                    {person.image_url ? (
                      <img src={person.image_url} alt={person.name} className="w-full h-full object-cover" />
                    ) : (
                      <GraduationCap className="text-muted-foreground w-8 h-8" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-semibold text-base">{person.name}</h3>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                        {person.category === "supervisor" ? "Supervisor" : "Co-Supervisor"}
                      </span>
                    </div>
                    <p className="text-cyan-400 text-xs mt-0.5">{person.role}</p>
                    {person.bio && <p className="text-xs text-muted-foreground mt-2 leading-relaxed">{person.bio}</p>}
                  </div>
                </article>
              ))}
            </div>
          </motion.section>
        )}

        {/* Research Team Section */}
        {teamMembers.length > 0 && (
          <motion.section
            initial="hidden"
            whileInView="visible"
            viewport={{ once: true }}
            variants={fadeUp}
          >
            <div className="flex items-center gap-2.5 mb-6">
              <Users className="w-6 h-6 text-cyan-400" />
              <h2 className="text-2xl font-bold">Research Team</h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              {teamMembers.map((person) => (
                <article
                  key={person.id}
                  className="bg-card/60 border border-white/10 rounded-2xl p-5 flex gap-4 hover:border-cyan-500/40 transition-colors"
                >
                  <div className="w-20 h-20 shrink-0 rounded-full overflow-hidden bg-slate-900 border border-white/15 flex items-center justify-center">
                    {person.image_url ? (
                      <img src={person.image_url} alt={person.name} className="w-full h-full object-cover" />
                    ) : (
                      <Users className="text-muted-foreground w-8 h-8" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="font-semibold text-base">{person.name}</h3>
                    <p className="text-cyan-400 text-xs mt-0.5">{person.role}</p>
                    {person.bio && <p className="text-xs text-muted-foreground mt-2 leading-relaxed">{person.bio}</p>}
                  </div>
                </article>
              ))}
            </div>
          </motion.section>
        )}

        {/* Research Documents Section */}
        {documents.length > 0 && (
          <motion.section
            initial="hidden"
            whileInView="visible"
            viewport={{ once: true }}
            variants={fadeUp}
          >
            <div className="flex items-center gap-2.5 mb-6">
              <FileText className="w-6 h-6 text-cyan-400" />
              <h2 className="text-2xl font-bold">Research Documents</h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {documents.map((doc) => (
                <a
                  key={doc.id}
                  href={doc.file_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-5 rounded-2xl bg-card/60 border border-white/10 hover:border-cyan-500/40 transition-colors flex items-center justify-between gap-4"
                >
                  <div className="min-w-0">
                    <h3 className="font-semibold text-sm truncate">{doc.title}</h3>
                    {doc.description && (
                      <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{doc.description}</p>
                    )}
                  </div>
                  <Download className="w-4 h-4 text-cyan-400 shrink-0" />
                </a>
              ))}
            </div>
          </motion.section>
        )}
      </div>
    </div>
  );
}
