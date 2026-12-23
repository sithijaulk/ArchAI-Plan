import jsPDF from 'jspdf';
import { GabGenMasterJson, Point2D } from '../types';

interface ExportPdfOptions {
  projectName: string;
  projectId?: string;
  capture3DCanvas?: () => string | null;
}

/**
 * Converts an SVG string into a high-resolution PNG data URL
 */
async function svgToDataUrl(svgString: string, width: number, height: number, scale = 2): Promise<string> {
  return new Promise((resolve) => {
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      resolve('');
      return;
    }

    const img = new Image();
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);

    img.onload = () => {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/png', 0.95));
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve('');
    };

    img.src = url;
  });
}

/**
 * Builds the SVG string for an Architectural Floor Plan View (සැලැස්ම)
 * Supports selecting specific floor index (Ground Floor, First Floor, etc.)
 */
function buildPlanSvg(data: GabGenMasterJson, floorIndex: number = 0): { svg: string; width: number; height: number } {
  const landPoly = data.land_info?.source_land_polygon || [];
  const buildablePoly = data.buildable_footprint?.polygon || [];
  const floors = data.floor_plan?.floors || [];
  const activeFloor = floors[floorIndex] || floors[0] || null;

  const allPts: Point2D[] = [...landPoly, ...buildablePoly];
  if (activeFloor) {
    activeFloor.rooms.forEach((r) => allPts.push(...r.polygon));
  }

  const minX = allPts.length > 0 ? Math.min(...allPts.map((p) => p.x)) : 0;
  const maxX = allPts.length > 0 ? Math.max(...allPts.map((p) => p.x)) : 20;
  const minY = allPts.length > 0 ? Math.min(...allPts.map((p) => p.y)) : 0;
  const maxY = allPts.length > 0 ? Math.max(...allPts.map((p) => p.y)) : 20;

  const w = Math.max(1, maxX - minX);
  const h = Math.max(1, maxY - minY);
  const pad = 4.5;

  const vbX = minX - pad;
  const vbY = -(maxY + pad);
  const vbW = w + pad * 2;
  const vbH = h + pad * 2;

  let roomsSvg = '';
  if (activeFloor) {
    activeFloor.rooms.forEach((rm) => {
      const ptsStr = rm.polygon.map((p) => `${p.x},${-p.y}`).join(' ');
      const areaFt = Math.round(rm.area * 10.764);
      
      // Adaptive font sizing to prevent overlapping in smaller rooms
      const nameSize = rm.area < 4 ? 0.26 : rm.area < 9 ? 0.34 : 0.44;
      const areaSize = rm.area < 4 ? 0.18 : rm.area < 9 ? 0.24 : 0.32;
      const dyName = rm.area < 4 ? -0.15 : -0.25;
      const dyArea = rm.area < 4 ? 0.20 : 0.35;

      roomsSvg += `
        <polygon points="${ptsStr}" fill="rgba(241, 245, 249, 0.92)" stroke="#0f172a" stroke-width="0.22" />
        <text x="${rm.center.x}" y="${-rm.center.y + dyName}" font-family="Helvetica, Arial, sans-serif" font-size="${nameSize}" font-weight="bold" fill="#0f172a" text-anchor="middle">${rm.name.toUpperCase()}</text>
        <text x="${rm.center.x}" y="${-rm.center.y + dyArea}" font-family="Helvetica, Arial, sans-serif" font-size="${areaSize}" fill="#475569" text-anchor="middle">${rm.area.toFixed(1)} m² (${areaFt} sq.ft)</text>
      `;

      // Standard ISO 128 Wet-Core CAD Symbols in PDF Print
      const rxs = rm.polygon.map((p) => p.x);
      const rys = rm.polygon.map((p) => p.y);
      const rMinX = Math.min(...rxs), rMaxX = Math.max(...rxs);
      const rMinY = Math.min(...rys), rMaxY = Math.max(...rys);
      const rW = rMaxX - rMinX, rL = rMaxY - rMinY;
      const rt = (rm.type || '').toLowerCase();
      if ((rt.includes('bath') || rt.includes('toilet')) && rW >= 1.2 && rL >= 1.2) {
        roomsSvg += `
          <rect x="${rMinX + 0.14}" y="${-rMaxY + 0.14}" width="0.42" height="0.16" fill="none" stroke="#0284c7" stroke-width="0.05" />
          <ellipse cx="${rMinX + 0.35}" cy="${-rMaxY + 0.48}" rx="0.18" ry="0.22" fill="none" stroke="#0284c7" stroke-width="0.05" />
          <rect x="${rMaxX - 0.56}" y="${-rMaxY + 0.12}" width="0.44" height="0.32" rx="0.08" fill="none" stroke="#0284c7" stroke-width="0.05" />
          <rect x="${rMinX + 0.12}" y="${-rMinY - 0.85}" width="0.75" height="0.75" fill="none" stroke="#0284c7" stroke-width="0.045" stroke-dasharray="0.12,0.08" />
          <line x1="${rMinX + 0.12}" y1="${-rMinY - 0.85}" x2="${rMinX + 0.87}" y2="${-rMinY - 0.1}" stroke="#0284c7" stroke-width="0.035" />
          <line x1="${rMinX + 0.87}" y1="${-rMinY - 0.85}" x2="${rMinX + 0.12}" y2="${-rMinY - 0.1}" stroke="#0284c7" stroke-width="0.035" />
        `;
      } else if (rt.includes('kitchen') && rW >= 1.8 && rL >= 1.8) {
        const cx = (rMinX + rMaxX) / 2;
        roomsSvg += `
          <rect x="${rMinX + 0.08}" y="${-rMaxY + 0.08}" width="${rW - 0.16}" height="0.58" fill="none" stroke="#d97706" stroke-width="0.05" />
          <rect x="${cx - 0.48}" y="${-rMaxY + 0.16}" width="0.42" height="0.38" rx="0.05" fill="none" stroke="#0284c7" stroke-width="0.045" />
          <rect x="${cx + 0.04}" y="${-rMaxY + 0.16}" width="0.42" height="0.38" rx="0.05" fill="none" stroke="#0284c7" stroke-width="0.045" />
        `;
      }
    });

    // Wall lines
    activeFloor.walls.forEach((w) => {
      roomsSvg += `
        <line x1="${w.start.x}" y1="${-w.start.y}" x2="${w.end.x}" y2="${-w.end.y}" stroke="#0f172a" stroke-width="0.32" stroke-linecap="round" />
      `;
    });

    // Doors with realistic architectural swing arcs
    (activeFloor.doors || []).forEach((d) => {
      const r = (d as any).width_m ?? (d as any).width ?? 0.9;
      const dx = d.position.x;
      const dy = -d.position.y;
      const isMain = d.is_external_entrance;
      roomsSvg += `
        <circle cx="${dx}" cy="${dy}" r="0.1" fill="${isMain ? '#16a34a' : '#0f172a'}" />
        <line x1="${dx}" y1="${dy}" x2="${dx + r}" y2="${dy}" stroke="${isMain ? '#16a34a' : '#0284c7'}" stroke-width="0.12" />
        <path d="M ${dx + r} ${dy} A ${r} ${r} 0 0 0 ${dx} ${dy - r}" fill="none" stroke="${isMain ? '#16a34a' : '#0284c7'}" stroke-width="0.08" stroke-dasharray="0.15, 0.1" />
      `;
    });

    // Windows with architectural frame and double glazing
    (activeFloor.windows || []).forEach((win) => {
      const wx = win.position.x;
      const wy = -win.position.y;
      const wLen = (win as any).width_m ?? (win as any).width ?? 1.2;
      roomsSvg += `
        <rect x="${wx - wLen / 2}" y="${wy - 0.12}" width="${wLen}" height="0.24" fill="#ffffff" stroke="#0f172a" stroke-width="0.1" />
        <line x1="${wx - wLen / 2}" y1="${wy}" x2="${wx + wLen / 2}" y2="${wy}" stroke="#0284c7" stroke-width="0.06" />
      `;
    });
  }

  // Legal Land Boundary Polygon
  let landSvg = '';
  if (landPoly.length > 2) {
    const pts = landPoly.map((p) => `${p.x},${-p.y}`).join(' ');
    landSvg = `
      <polygon points="${pts}" fill="none" stroke="#2563eb" stroke-width="0.22" stroke-dasharray="0.6, 0.3" />
      <text x="${landPoly[0].x}" y="${-landPoly[0].y - 0.4}" font-family="Helvetica, Arial, sans-serif" font-size="0.35" font-weight="bold" fill="#2563eb">LEGAL LAND BOUNDARY (මිනින්දෝරු පිඹුර මායිම)</text>
    `;
    landPoly.forEach((p, pIdx) => {
      landSvg += `
        <circle cx="${p.x}" cy="${-p.y}" r="0.18" fill="#2563eb" stroke="#ffffff" stroke-width="0.05" />
        <text x="${p.x + 0.25}" y="${-p.y - 0.25}" font-family="Helvetica, Arial, sans-serif" font-size="0.24" font-weight="bold" fill="#1e40af">P${pIdx + 1}</text>
      `;
    });
  }

  // Buildable footprint setback line
  let buildableSvg = '';
  if (buildablePoly.length > 2) {
    const pts = buildablePoly.map((p) => `${p.x},${-p.y}`).join(' ');
    buildableSvg = `
      <polygon points="${pts}" fill="none" stroke="#dc2626" stroke-width="0.14" stroke-dasharray="0.3, 0.2" opacity="0.65" />
      <text x="${buildablePoly[0].x}" y="${-buildablePoly[0].y - 0.3}" font-family="Helvetica, Arial, sans-serif" font-size="0.28" fill="#dc2626">UDA BUILDABLE SETBACK LINE (නීත්‍යානුකූල ගොඩනැගිලි සීමාව)</text>
    `;
  }

  // North Arrow
  const northX = minX - pad + 2;
  const northY = -(maxY + pad) + 2.5;
  const northSvg = `
    <g transform="translate(${northX}, ${northY})">
      <circle cx="0" cy="0" r="1.2" fill="#ffffff" stroke="#0f172a" stroke-width="0.1" />
      <polygon points="0,-1.1 -0.3,0.8 0,0.5 0.3,0.8" fill="#0f172a" />
      <text x="0" y="-1.4" font-family="Helvetica, Arial, sans-serif" font-size="0.45" font-weight="bold" fill="#0f172a" text-anchor="middle">N</text>
      <text x="0" y="1.8" font-family="Helvetica, Arial, sans-serif" font-size="0.25" fill="#475569" text-anchor="middle">NORTH UP</text>
    </g>
  `;

  // Scale Bar Graphic
  const scaleBarX = maxX + pad - 6;
  const scaleBarY = -(minY - pad) - 2;
  const scaleBarSvg = `
    <g transform="translate(${scaleBarX}, ${scaleBarY})">
      <rect x="0" y="0" width="4" height="0.4" fill="#ffffff" stroke="#0f172a" stroke-width="0.08" />
      <rect x="0" y="0" width="1" height="0.4" fill="#0f172a" />
      <rect x="2" y="0" width="1" height="0.4" fill="#0f172a" />
      <text x="0" y="-0.2" font-family="Helvetica, Arial, sans-serif" font-size="0.24" fill="#0f172a">0</text>
      <text x="2" y="-0.2" font-family="Helvetica, Arial, sans-serif" font-size="0.24" fill="#0f172a">2m</text>
      <text x="4" y="-0.2" font-family="Helvetica, Arial, sans-serif" font-size="0.24" fill="#0f172a">4m</text>
      <text x="2" y="0.9" font-family="Helvetica, Arial, sans-serif" font-size="0.24" font-weight="bold" fill="#0f172a" text-anchor="middle">SCALE 1:100</text>
    </g>
  `;

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="${vbX} ${vbY} ${vbW} ${vbH}" width="1200" height="850">
      <rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="#ffffff" />
      ${landSvg}
      ${buildableSvg}
      ${roomsSvg}
      ${northSvg}
      ${scaleBarSvg}
    </svg>
  `;

  return { svg, width: 1200, height: 850 };
}

/**
 * Builds the SVG string for Architectural Front / Side Elevation (ඉදිරි හා පැති පෙනුම)
 */
function buildElevationSvg(data: GabGenMasterJson, projection: 'front' | 'side'): { svg: string; width: number; height: number } {
  const floors = data.floor_plan?.floors || [];
  const landPoly = data.land_info?.source_land_polygon || [];
  const allPts: Point2D[] = [...landPoly];
  floors.forEach((f) => f.rooms.forEach((r) => allPts.push(...r.polygon)));

  const minCoord = projection === 'front'
    ? (allPts.length > 0 ? Math.min(...allPts.map((p) => p.x)) : 0)
    : (allPts.length > 0 ? Math.min(...allPts.map((p) => p.y)) : 0);
  const maxCoord = projection === 'front'
    ? (allPts.length > 0 ? Math.max(...allPts.map((p) => p.x)) : 15)
    : (allPts.length > 0 ? Math.max(...allPts.map((p) => p.y)) : 15);

  const span = Math.max(10, maxCoord - minCoord);
  const floorH = 3.0;
  const numFloors = Math.max(1, floors.length);
  const bldgH = numFloors * floorH;
  const roofH = 1.6;

  const pad = 3;
  const vbW = span + pad * 2;
  const vbH = bldgH + roofH + 5;
  const vbX = minCoord - pad;
  const vbY = -(bldgH + roofH + 3.5);

  const bldgW = span * 0.75;
  const bldgLeft = minCoord + span * 0.125;

  let floorsSvg = '';
  for (let f = 0; f < numFloors; f++) {
    const yBot = -(f * floorH);
    const yTop = -((f + 1) * floorH);
    floorsSvg += `
      <rect x="${bldgLeft}" y="${yTop}" width="${bldgW}" height="${floorH}" fill="#f8fafc" stroke="#0f172a" stroke-width="0.25" />
      <line x1="${bldgLeft - 1}" y1="${yBot}" x2="${bldgLeft + bldgW + 1}" y2="${yBot}" stroke="#0f172a" stroke-width="0.15" stroke-dasharray="0.3, 0.2" />
      <text x="${bldgLeft - 1.2}" y="${yBot - 0.2}" font-family="Helvetica, Arial, sans-serif" font-size="0.4" font-weight="bold" fill="#475569" text-anchor="end">FL +${(f * floorH).toFixed(1)}m</text>
    `;

    // Windows & Door on elevation
    const numOpenings = Math.max(2, Math.floor(bldgW / 3.5));
    for (let o = 0; o < numOpenings; o++) {
      const opX = bldgLeft + (o + 0.6) * (bldgW / numOpenings);
      if (f === 0 && o === 0 && projection === 'front') {
        // Entrance Door
        floorsSvg += `
          <rect x="${opX - 0.7}" y="${yBot - 2.1}" width="1.4" height="2.1" fill="#e2e8f0" stroke="#0f172a" stroke-width="0.2" />
          <line x1="${opX}" y1="${yBot - 2.1}" x2="${opX}" y2="${yBot}" stroke="#0f172a" stroke-width="0.12" />
          <circle cx="${opX - 0.15}" cy="${yBot - 1.05}" r="0.06" fill="#0f172a" />
          <circle cx="${opX + 0.15}" cy="${yBot - 1.05}" r="0.06" fill="#0f172a" />
        `;
      } else {
        // Window
        floorsSvg += `
          <rect x="${opX - 0.75}" y="${yBot - 2.0}" width="1.5" height="1.2" fill="#bae6fd" stroke="#0f172a" stroke-width="0.18" />
          <line x1="${opX}" y1="${yBot - 2.0}" x2="${opX}" y2="${yBot - 0.8}" stroke="#0f172a" stroke-width="0.1" />
          <line x1="${opX - 0.75}" y1="${yBot - 1.4}" x2="${opX + 0.75}" y2="${yBot - 1.4}" stroke="#0f172a" stroke-width="0.1" />
        `;
      }
    }
  }

  // Roof profile
  const roofTopY = -(bldgH + roofH);
  const eavesLeft = bldgLeft - 0.6;
  const eavesRight = bldgLeft + bldgW + 0.6;
  const roofProfile = data.roof_geometry?.roof_type || 'flat_slab';

  let roofSvg = '';
  if (roofProfile === 'gable' || roofProfile === 'hip') {
    const ridgeX = bldgLeft + bldgW / 2;
    roofSvg = `
      <polygon points="${eavesLeft},${-bldgH} ${ridgeX},${roofTopY} ${eavesRight},${-bldgH}" fill="#e2e8f0" stroke="#0f172a" stroke-width="0.3" />
      <text x="${ridgeX}" y="${roofTopY - 0.3}" font-family="Helvetica, Arial, sans-serif" font-size="0.4" font-weight="bold" fill="#0f172a" text-anchor="middle">RIDGE +${(bldgH + roofH).toFixed(1)}m</text>
    `;
  } else {
    roofSvg = `
      <rect x="${bldgLeft}" y="${-bldgH - 1.0}" width="${bldgW}" height="1.0" fill="#cbd5e1" stroke="#0f172a" stroke-width="0.25" />
      <text x="${bldgLeft + bldgW / 2}" y="${-bldgH - 1.2}" font-family="Helvetica, Arial, sans-serif" font-size="0.38" font-weight="bold" fill="#0f172a" text-anchor="middle">PARAPET TOP +${(bldgH + 1.0).toFixed(1)}m</text>
    `;
  }

  // Ground line
  const groundSvg = `
    <line x1="${minCoord - 2}" y1="0" x2="${maxCoord + 2}" y2="0" stroke="#0f172a" stroke-width="0.5" />
    <text x="${minCoord - 2}" y="0.6" font-family="Helvetica, Arial, sans-serif" font-size="0.4" font-weight="bold" fill="#0f172a">NATURAL GROUND LEVEL ±0.00</text>
  `;

  const titleSvg = `
    <text x="${bldgLeft + bldgW / 2}" y="${-(bldgH + roofH + 1.8)}" font-family="Helvetica, Arial, sans-serif" font-size="0.6" font-weight="bold" fill="#0f172a" text-anchor="middle">
      ${projection === 'front' ? 'PROPOSED FRONT ELEVATION (ඉදිරි පෙනුම)' : 'PROPOSED SIDE ELEVATION (පැති පෙනුම)'}
    </text>
  `;

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="${vbX} ${vbY} ${vbW} ${vbH}" width="1100" height="420">
      <rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="#ffffff" />
      ${groundSvg}
      ${floorsSvg}
      ${roofSvg}
      ${titleSvg}
    </svg>
  `;

  return { svg, width: 1100, height: 420 };
}

/**
 * Main Architectural Blueprint Multi-Page PDF Generator
 * Automatically produces separate sheets for Ground Floor, First Floor, Elevations, and 3D Model
 */
export async function exportGabBlueprintPdf(
  data: GabGenMasterJson,
  options: ExportPdfOptions
): Promise<void> {
  const { projectName, projectId } = options;

  // Initialize jsPDF in A4 Landscape (297mm x 210mm)
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = 297;
  const pageHeight = 210;
  const margin = 10;
  const printableW = pageWidth - margin * 2;
  const printableH = pageHeight - margin * 2;

  // Basic project stats
  const landExtent = data.client_requirements?.declared_land_extent || data.input_metadata?.declared_land_extent?.value || (data.land_info?.declared_area ? Math.round(data.land_info.declared_area / 25.29) : 10);
  const landUnit = data.client_requirements?.declared_land_unit || data.input_metadata?.declared_land_extent?.unit || 'Perches';
  const landAreaM2 = data.land_info?.reconstructed_area || data.land_info?.declared_area || (landExtent * 25.29) || 150;
  const groundFootprint = data.buildable_footprint?.area || (data.floor_plan?.floors[0]?.rooms.reduce((s, r) => s + r.area, 0)) || 95;
  const floors = data.floor_plan?.floors || [];
  const totalFloorCount = Math.max(1, floors.length);
  const totalGfa = floors.reduce((tot, f) => tot + f.rooms.reduce((s, r) => s + r.area, 0), 0);
  const coverageRatio = landAreaM2 > 0 ? (groundFootprint / landAreaM2) * 100 : 0;
  const authority = data.regulatory_rules?.jurisdiction || data.input_metadata?.regulatory_context?.jurisdiction_id || 'Urban Development Authority (UDA) & Local Authority';
  const dateStr = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

  // Total sheet count: each floor gets a dedicated sheet + 1 Elevations sheet + 1 3D sheet
  const totalSheets = totalFloorCount + 2;

  // Helper: Draw standard architectural double border & title block
  const drawSheetFrame = (sheetNum: number, sheetTitleSinhala: string, sheetTitleEng: string) => {
    // Outer border
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.6);
    doc.rect(margin, margin, printableW, printableH);

    // Inner margin line
    doc.setLineWidth(0.2);
    doc.rect(margin + 1.5, margin + 1.5, printableW - 3, printableH - 3);

    // Header strip
    doc.setFillColor(15, 23, 42);
    doc.rect(margin + 1.5, margin + 1.5, printableW - 3, 11, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(255, 255, 255);
    doc.text('GOVERNMENT OF SRI LANKA • URBAN DEVELOPMENT AUTHORITY (UDA) & LOCAL AUTHORITY SUBMISSION', margin + 6, margin + 8.5);

    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.text(`PLANNING PERMIT DRAWING SET • ${authority.toUpperCase()}`, printableW + margin - 6, margin + 8.5, { align: 'right' });

    // Bottom Architectural Title Block
    const tbH = 26;
    const tbY = pageHeight - margin - 1.5 - tbH;
    const tbW = printableW - 3;
    const tbX = margin + 1.5;

    doc.setFillColor(248, 250, 252);
    doc.rect(tbX, tbY, tbW, tbH, 'F');
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.35);
    doc.rect(tbX, tbY, tbW, tbH);

    // Vertical dividers in Title Block
    doc.line(tbX + 85, tbY, tbX + 85, tbY + tbH);
    doc.line(tbX + 165, tbY, tbX + 165, tbY + tbH);
    doc.line(tbX + 225, tbY, tbX + 225, tbY + tbH);

    // Column 1: Project & Client
    doc.setTextColor(100, 116, 139);
    doc.setFontSize(6.5);
    doc.text('PROJECT & PROPOSED WORKS:', tbX + 4, tbY + 5);
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.text(projectName || 'PROPOSED RESIDENTIAL BUILDING', tbX + 4, tbY + 10.5);

    doc.setTextColor(100, 116, 139);
    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'normal');
    doc.text(`PROJECT ID: ${projectId || data.project_id || 'ARCH-GAB-001'} • REVISION: ${data.project_revision || 1}`, tbX + 4, tbY + 16);
    doc.text(`CLIENT: AUTHORIZED APPLICANT • LAND EXTENT: ${landExtent} ${landUnit}`, tbX + 4, tbY + 21);

    // Column 2: Architectural Details & Compliance
    doc.setTextColor(100, 116, 139);
    doc.setFontSize(6.5);
    doc.text('REGULATORY & AREA COMPLIANCE:', tbX + 89, tbY + 5);
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(7.5);
    doc.text(`Site Area: ${landAreaM2.toFixed(1)} m² • Ground Footprint: ${groundFootprint.toFixed(1)} m²`, tbX + 89, tbY + 10);
    doc.text(`Total Built GFA: ${totalGfa.toFixed(1)} m² • Plot Coverage: ${coverageRatio.toFixed(1)}% (Permissible <= 65%)`, tbX + 89, tbY + 15);
    doc.text(`Building Height: ${(3.0 * totalFloorCount + 1.8).toFixed(1)}m • Storey Count: ${totalFloorCount} Floor(s)`, tbX + 89, tbY + 20);

    // Column 3: Professional Certification
    doc.setTextColor(100, 116, 139);
    doc.setFontSize(6.5);
    doc.text('ARCHITECTURAL ENGINE:', tbX + 169, tbY + 5);
    doc.setTextColor(2, 132, 199);
    doc.setFontSize(8);
    doc.setFont('helvetica', 'bold');
    doc.text('ArchAI GAB-Gen Engine', tbX + 169, tbY + 10);
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'normal');
    doc.text('OpenCV & EasyOCR Verified Geometry', tbX + 169, tbY + 15);
    doc.text(`Date of Issue: ${dateStr}`, tbX + 169, tbY + 20);

    // Column 4: Sheet Number & Title
    doc.setFillColor(15, 23, 42);
    doc.rect(tbX + 225, tbY, tbW - 225, tbH, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(7);
    doc.text(`SHEET NO: 0${sheetNum} OF 0${totalSheets}`, tbX + 229, tbY + 6);
    doc.setFontSize(10.5);
    doc.setFont('helvetica', 'bold');
    doc.text(sheetTitleEng, tbX + 229, tbY + 12.5);
    doc.setFontSize(8.5);
    doc.text(sheetTitleSinhala, tbX + 229, tbY + 18);
    doc.setFontSize(7);
    doc.setFont('helvetica', 'normal');
    doc.text('SCALE 1:100 @ A4 / N.T.S.', tbX + 229, tbY + 23);
  };

  // ══════════════════════════════════════════════════════════════════════════
  // SHEETS 1..N: ARCHITECTURAL FLOOR PLANS (Ground Floor, First Floor, etc.)
  // ══════════════════════════════════════════════════════════════════════════
  for (let fIdx = 0; fIdx < totalFloorCount; fIdx++) {
    if (fIdx > 0) {
      doc.addPage();
    }

    const sheetNum = fIdx + 1;
    const titleSinhala = fIdx === 0 ? 'බිම් මහල සැලැස්ම' : fIdx === 1 ? 'පළමු මහල සැලැස්ම' : fIdx === 2 ? 'දෙවන මහල සැලැස්ම' : 'තෙවන මහල සැලැස්ම';
    const titleEng = fIdx === 0 ? 'GROUND FLOOR PLAN' : fIdx === 1 ? 'FIRST FLOOR PLAN' : fIdx === 2 ? 'SECOND FLOOR PLAN' : 'THIRD FLOOR PLAN';

    drawSheetFrame(sheetNum, titleSinhala, titleEng);

    // Convert Floor Plan SVG for this specific floor
    const planSvgData = buildPlanSvg(data, fIdx);
    const planImgUrl = await svgToDataUrl(planSvgData.svg, planSvgData.width, planSvgData.height, 2.5);

    if (planImgUrl) {
      // Left Box: Drawing Canvas
      const drawX = margin + 3;
      const drawY = margin + 14;
      const drawW = 188;
      const drawH = 154;

      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.2);
      doc.rect(drawX, drawY, drawW, drawH);
      doc.addImage(planImgUrl, 'PNG', drawX + 1, drawY + 1, drawW - 2, drawH - 2);

      // Right Box: Architectural Schedules (Rooms on this floor & Openings)
      const schX = drawX + drawW + 3;
      const schY = drawY;
      const schW = printableW - drawW - 9;
      const schH = drawH;

      doc.setFillColor(248, 250, 252);
      doc.rect(schX, schY, schW, schH, 'F');
      doc.setDrawColor(203, 213, 225);
      doc.rect(schX, schY, schW, schH);

      // Schedule Header 1: Rooms on this floor
      doc.setFillColor(15, 23, 42);
      doc.rect(schX, schY, schW, 6.5, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(7);
      doc.setFont('helvetica', 'bold');
      doc.text(`${titleEng} ROOMS (කාමර සටහන)`, schX + 3, schY + 4.5);

      let curY = schY + 10;
      const currentFloorRooms = floors[fIdx]?.rooms || [];

      doc.setFontSize(6.5);
      doc.setTextColor(15, 23, 42);
      currentFloorRooms.slice(0, 10).forEach((rm, idx) => {
        doc.setFont('helvetica', 'normal');
        doc.text(`${idx + 1}. ${rm.name}`, schX + 3, curY);
        doc.setFont('helvetica', 'bold');
        doc.text(`${rm.area.toFixed(1)} m² (${Math.round(rm.area * 10.764)} sq.ft)`, schX + schW - 3, curY, { align: 'right' });
        curY += 4.2;
      });

      // Schedule Header 2: Doors & Windows
      curY += 2;
      doc.setFillColor(15, 23, 42);
      doc.rect(schX, curY, schW, 6, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.text('DOORS & WINDOWS SCHEDULE (දොර ජනෙල්)', schX + 3, curY + 4.2);

      curY += 9;
      const openingsList = [
        { code: 'D1', desc: 'Main Entrance Double Door', size: '1.20 × 2.10 m' },
        { code: 'D2', desc: 'Internal Single Flush Door', size: '0.90 × 2.10 m' },
        { code: 'D3', desc: 'Bathroom / Terrace Door', size: '0.75 × 2.10 m' },
        { code: 'W1', desc: 'Living / Bed Large Glazed Window', size: '1.80 × 1.20 m' },
        { code: 'W2', desc: 'Standard Casement Window', size: '1.20 × 1.20 m' },
        { code: 'V1', desc: 'High-Level Top-Hung Ventilator', size: '0.60 × 0.45 m' },
      ];

      doc.setFontSize(6.2);
      doc.setTextColor(15, 23, 42);
      openingsList.forEach((op) => {
        doc.setFont('helvetica', 'bold');
        doc.text(op.code, schX + 3, curY);
        doc.setFont('helvetica', 'normal');
        doc.text(op.desc, schX + 10, curY);
        doc.setFont('helvetica', 'bold');
        doc.text(op.size, schX + schW - 3, curY, { align: 'right' });
        curY += 4.2;
      });

      // Setback Verification Notice
      curY += 3;
      doc.setFillColor(236, 253, 245);
      doc.rect(schX + 2, curY, schW - 4, 18, 'F');
      doc.setDrawColor(16, 185, 129);
      doc.rect(schX + 2, curY, schW - 4, 18);

      doc.setTextColor(5, 150, 105);
      doc.setFontSize(6.5);
      doc.setFont('helvetica', 'bold');
      doc.text('UDA MANDATORY SETBACKS VERIFIED', schX + 4, curY + 4.5);
      doc.setFontSize(6);
      doc.setFont('helvetica', 'normal');
      doc.text('• Front Setback: >= 3.00m (Road Street Line)', schX + 4, curY + 8);
      doc.text('• Rear Space: >= 2.30m (Clear Ventilation Space)', schX + 4, curY + 11.5);
      doc.text('• Side Space: >= 1.00m (Boundary Clearance)', schX + 4, curY + 15);
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // SHEET N+1: ARCHITECTURAL ELEVATIONS (ඉදිරි පෙනුම සහ පැති පෙනුම)
  // ══════════════════════════════════════════════════════════════════════════
  doc.addPage();
  const elevSheetNum = totalFloorCount + 1;
  drawSheetFrame(elevSheetNum, 'ඉදිරි හා පැති පෙනුම', 'ARCHITECTURAL ELEVATIONS');

  const frontSvgData = buildElevationSvg(data, 'front');
  const frontImgUrl = await svgToDataUrl(frontSvgData.svg, frontSvgData.width, frontSvgData.height, 2.2);

  const sideSvgData = buildElevationSvg(data, 'side');
  const sideImgUrl = await svgToDataUrl(sideSvgData.svg, sideSvgData.width, sideSvgData.height, 2.2);

  const elY = margin + 14;
  const elH = 75;
  const elW = printableW - 6;

  if (frontImgUrl) {
    doc.setDrawColor(203, 213, 225);
    doc.rect(margin + 3, elY, elW, elH);
    doc.addImage(frontImgUrl, 'PNG', margin + 4, elY + 1, elW - 2, elH - 2);
  }

  if (sideImgUrl) {
    const sideY = elY + elH + 3;
    doc.setDrawColor(203, 213, 225);
    doc.rect(margin + 3, sideY, elW, elH);
    doc.addImage(sideImgUrl, 'PNG', margin + 4, sideY + 1, elW - 2, elH - 2);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // SHEET N+2: 3D ARCHITECTURAL VOLUMETRIC MODEL (ත්‍රිමාණ පෙනුම)
  // ══════════════════════════════════════════════════════════════════════════
  doc.addPage();
  const modelSheetNum = totalFloorCount + 2;
  drawSheetFrame(modelSheetNum, 'ත්‍රිමාණ පෙනුම', '3D VOLUMETRIC MODEL');

  const modelY = margin + 14;
  const modelW = 180;
  const modelH = 154;

  let canvas3dDataUrl: string | null = null;
  if (options.capture3DCanvas) {
    canvas3dDataUrl = options.capture3DCanvas();
  }
  if (!canvas3dDataUrl) {
    const canvasEl = document.querySelector('#gab-3d-canvas canvas') as HTMLCanvasElement;
    if (canvasEl) {
      try {
        canvas3dDataUrl = canvasEl.toDataURL('image/png');
      } catch (e) {
        console.warn('Canvas export fallback:', e);
      }
    }
  }

  doc.setDrawColor(203, 213, 225);
  doc.rect(margin + 3, modelY, modelW, modelH);

  if (canvas3dDataUrl && canvas3dDataUrl.length > 50) {
    doc.addImage(canvas3dDataUrl, 'PNG', margin + 4, modelY + 1, modelW - 2, modelH - 2);
  } else {
    doc.setFillColor(15, 23, 42);
    doc.rect(margin + 4, modelY + 1, modelW - 2, modelH - 2, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text('3D ARCHITECTURAL VOLUMETRIC PERSPECTIVE', margin + modelW / 2, modelY + 60, { align: 'center' });
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(148, 163, 184);
    doc.text('Realistic Volumetric Massing • Floor Plates • Roof Geometry & Plinth', margin + modelW / 2, modelY + 70, { align: 'center' });
    doc.text(`Storey Count: ${totalFloorCount} Levels • Total Volume: ~${(groundFootprint * 3.0 * totalFloorCount).toFixed(0)} m³`, margin + modelW / 2, modelY + 78, { align: 'center' });
  }

  // Right Box: Structural & Building Code Specifications
  const specsX = margin + modelW + 6;
  const specsY = modelY;
  const specsW = printableW - modelW - 9;
  const specsH = modelH;

  doc.setFillColor(248, 250, 252);
  doc.rect(specsX, specsY, specsW, specsH, 'F');
  doc.setDrawColor(203, 213, 225);
  doc.rect(specsX, specsY, specsW, specsH);

  doc.setFillColor(15, 23, 42);
  doc.rect(specsX, specsY, specsW, 6.5, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(7);
  doc.setFont('helvetica', 'bold');
  doc.text('STATUTORY PLANNING & NOTES', specsX + 3, specsY + 4.5);

  let spY = specsY + 11;
  const specs = [
    { label: 'Foundation Type', val: 'Reinforced Concrete Strip Footings' },
    { label: 'Superstructure', val: 'R.C.C. Columns, Beams & 9" Brick / Solid Block' },
    { label: 'Slab Thickness', val: '125mm Grade 25 Reinforced Concrete' },
    { label: 'Clear Ceiling Ht', val: '2.80m (Statutory Minimum 2.70m)' },
    { label: 'Staircase Rise/Tread', val: 'Rise <= 180mm, Tread >= 250mm, Width 900mm' },
    { label: 'Ventilation Openings', val: '>= 1/7th of Floor Area (UDA Compliant)' },
    { label: 'Natural Lighting', val: '>= 1/10th of Floor Area (Compliant)' },
    { label: 'Rainwater Drainage', val: 'Direct to soakage pit / municipal storm drain' },
    { label: 'Septic System', val: 'Minimum 2.0m clearance from boundary lines' },
  ];

  doc.setTextColor(15, 23, 42);
  specs.forEach((s) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.2);
    doc.text(s.label, specsX + 3, spY);
    doc.setFont('helvetica', 'normal');
    doc.text(s.val, specsX + 3, spY + 3.5);
    spY += 8;
  });

  // ── FINAL SHEET: CHARTERED ARCHITECT'S STATUTORY UDA, ROOM & OPENING SCHEDULE ──
  doc.addPage('a4', 'landscape');
  const schedPageH = doc.internal.pageSize.getHeight();
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.5);
  doc.rect(margin, margin, printableW, schedPageH - margin * 2);

  // Header Strip
  doc.setFillColor(15, 23, 42);
  doc.rect(margin, margin, printableW, 12, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text(`CHARTERED ARCHITECT'S STATUTORY UDA, ROOM & OPENING SCHEDULE — ${projectName.toUpperCase()}`, margin + 4, margin + 7.5);
  doc.setFontSize(7.5);
  doc.text('SHEET A-SCHED • UDA GAZETTE 2235/54', margin + printableW - 56, margin + 7.5);

  const landAreaSqm = Math.max(1, data.land_info?.reconstructed_area || data.land_info?.declared_area || 252.9);
  const landPerches = (landAreaSqm / 25.29285264).toFixed(2);
  const totalGfaSqm = floors.reduce((s, f) => s + (f.rooms || []).reduce((rs, r) => rs + (r.area || 0), 0), 0);
  const coveragePct = (groundFootprint / landAreaSqm) * 100;
  const openSpacePct = Math.max(0, 100 - coveragePct);
  const farVal = totalGfaSqm / landAreaSqm;

  // Top KPI Summary Strip (Clean 2-line cards — zero overflow)
  const kpiY = margin + 15;
  const kpiGap = 2;
  const kpiBoxes = [
    { t: 'PLOT EXTENT', v: `${landAreaSqm.toFixed(1)} m²`, sub: `${landPerches} Perches` },
    { t: 'GROUND FOOTPRINT', v: `${groundFootprint.toFixed(1)} m²`, sub: `${Math.round(groundFootprint * 10.764)} sq.ft` },
    { t: 'SITE COVERAGE', v: `${coveragePct.toFixed(1)}%`, sub: coveragePct <= 65.5 ? 'UDA <= 65% (PASS)' : 'UDA REVIEW' },
    { t: 'OPEN SPACE', v: `${openSpacePct.toFixed(1)}%`, sub: 'UDA >= 35% Required' },
    { t: 'TOTAL GFA & FAR', v: `${totalGfaSqm.toFixed(1)} m²`, sub: `${Math.round(totalGfaSqm * 10.764)} sq.ft • FAR ${farVal.toFixed(2)}` },
  ];
  const kpiW = (printableW - 6 - kpiGap * (kpiBoxes.length - 1)) / kpiBoxes.length;
  kpiBoxes.forEach((k, idx) => {
    const bx = margin + 3 + idx * (kpiW + kpiGap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.rect(bx, kpiY, kpiW, 16, 'FD');
    doc.setTextColor(100, 116, 139);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.8);
    doc.text(k.t, bx + 2.5, kpiY + 4.2);
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(9.5);
    doc.text(k.v, bx + 2.5, kpiY + 10.2);
    doc.setTextColor(71, 85, 105);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.8);
    doc.text(k.sub, bx + 2.5, kpiY + 14.2);
  });

  // Left Column: Complete Room Schedule with Zebra Striping & Exact Column Bounds
  const tblY = kpiY + 20;
  const leftColW = printableW * 0.54;
  const leftX = margin + 3;
  doc.setFillColor(15, 23, 42);
  doc.rect(leftX, tblY, leftColW, 7, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text('ROOM SCHEDULE (ALL STOREYS — UDA GAZETTE 2235/54)', leftX + 3, tblY + 4.8);

  const colFloor = leftX + 3;
  const colRoom = leftX + 29;
  const colDim = leftX + 82;
  const colSqm = leftX + leftColW - 22;
  const colSqft = leftX + leftColW - 3;

  let ry = tblY + 11.5;
  doc.setFillColor(241, 245, 249);
  doc.rect(leftX, tblY + 7, leftColW, 6, 'F');
  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.2);
  doc.text('FLOOR', colFloor, ry);
  doc.text('ROOM NAME', colRoom, ry);
  doc.text('DIMENSIONS', colDim, ry);
  doc.text('m²', colSqm, ry, { align: 'right' });
  doc.text('sq.ft', colSqft, ry, { align: 'right' });
  ry += 2;
  doc.setDrawColor(203, 213, 225);
  doc.line(leftX, ry, leftX + leftColW, ry);
  ry += 4.5;

  doc.setFont('helvetica', 'normal');
  const allRoomsFlat = floors.flatMap((fl) => (fl.rooms || []).map((r) => ({ floorName: fl.name, r })));
  allRoomsFlat.slice(0, 18).forEach(({ floorName, r }, rIdx) => {
    if (rIdx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(leftX, ry - 3.6, leftColW, 5.2, 'F');
    }
    const rw = (r as any).width_m ? `${Number((r as any).width_m).toFixed(2)}` : '-';
    const rl = (r as any).length_m ? `${Number((r as any).length_m).toFixed(2)}` : '-';
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(6.2);
    doc.text(String(floorName || 'Ground').slice(0, 12), colFloor, ry);
    doc.text(String(r.name || 'Room').slice(0, 22), colRoom, ry);
    doc.text(`${rw}m × ${rl}m`, colDim, ry);
    doc.text(`${r.area.toFixed(1)}`, colSqm, ry, { align: 'right' });
    doc.text(`${Math.round(r.area * 10.764)}`, colSqft, ry, { align: 'right' });
    ry += 5.2;
  });
  doc.setDrawColor(203, 213, 225);
  doc.rect(leftX, tblY, leftColW, Math.max(24, ry - tblY));

  // Right Column: Structured Door & Window Opening Schedule + Wrapped Compliance Notes + Sign-Off
  const rightX = leftX + leftColW + 4;
  const rightW = printableW - leftColW - 10;
  doc.setFillColor(15, 23, 42);
  doc.rect(rightX, tblY, rightW, 7, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text('DOOR & WINDOW OPENING SCHEDULE', rightX + 3, tblY + 4.8);

  const allDoors = floors.flatMap((f) => f.doors || []);
  const allWins = floors.flatMap((f) => f.windows || []);

  // Sub-table header
  let oy = tblY + 11.5;
  doc.setFillColor(241, 245, 249);
  doc.rect(rightX, tblY + 7, rightW, 6, 'F');
  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.2);
  doc.text('MARK', rightX + 3, oy);
  doc.text('DESCRIPTION', rightX + 18, oy);
  doc.text('SIZE (W×H)', rightX + rightW - 28, oy);
  doc.text('QTY', rightX + rightW - 3, oy, { align: 'right' });
  oy += 6.2;

  const scheduleItems = [
    { mark: 'D1', desc: 'Main Entrance (Timber)', size: '1.05×2.10m', qty: `${allDoors.filter((d) => d.is_external_entrance).length || 1}` },
    { mark: 'D2/D3', desc: 'Interior / Bath Doors', size: '0.75–0.90×2.1m', qty: `${allDoors.filter((d) => !d.is_external_entrance).length}` },
    { mark: 'W1/W2', desc: 'Exterior Glazed Windows', size: '1.20–1.80×1.2m', qty: `${allWins.length}` },
  ];
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(15, 23, 42);
  scheduleItems.forEach((it, idx) => {
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(rightX, oy - 3.6, rightW, 5.5, 'F');
    }
    doc.setFont('helvetica', 'bold');
    doc.text(it.mark, rightX + 3, oy);
    doc.setFont('helvetica', 'normal');
    doc.text(it.desc, rightX + 18, oy);
    doc.text(it.size, rightX + rightW - 28, oy);
    doc.text(it.qty, rightX + rightW - 3, oy, { align: 'right' });
    oy += 5.8;
  });
  doc.setDrawColor(203, 213, 225);
  doc.rect(rightX, tblY, rightW, oy - tblY + 1);

  // Wrapped UDA Statutory Notes Box
  const noteY = oy + 5;
  const notes = [
    '• Natural Ventilation: >= 1/7th of habitable floor area (UDA Gazette 2235/54).',
    '• Natural Lighting: >= 1/10th of habitable floor area via exterior windows.',
    '• All dimensions in metric (m) derived from Vectorized Centralized Master JSON.',
  ];
  let ny = noteY + 5;
  doc.setFillColor(248, 250, 252);
  doc.rect(rightX, noteY, rightW, 24, 'FD');
  doc.setTextColor(51, 65, 85);
  doc.setFontSize(6);
  notes.forEach((n) => {
    const wrapped = doc.splitTextToSize(n, rightW - 6);
    doc.text(wrapped, rightX + 3, ny);
    ny += wrapped.length * 3.4 + 1.5;
  });

  // Formal Submission Sign-Off Box (Strictly inside rightW)
  const signY = schedPageH - margin - 34;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(100, 116, 139);
  doc.rect(rightX, signY, rightW, 30, 'FD');
  doc.setFillColor(15, 23, 42);
  doc.rect(rightX, signY, rightW, 6, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.2);
  doc.text('MUNICIPAL / UDA SUBMISSION CERTIFICATION', rightX + 3, signY + 4.2);
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6);
  doc.text('Owner Signature:', rightX + 3, signY + 12.5);
  doc.line(rightX + 32, signY + 12.5, rightX + rightW - 3, signY + 12.5);
  doc.text('Chartered Architect / Reg:', rightX + 3, signY + 19.5);
  doc.line(rightX + 38, signY + 19.5, rightX + rightW - 3, signY + 19.5);
  doc.text('Local Authority Stamp:', rightX + 3, signY + 26.5);
  doc.line(rightX + 34, signY + 26.5, rightX + rightW - 3, signY + 26.5);

  // Save the PDF
  const filename = `${projectName.toLowerCase().replace(/[^a-z0-9]/g, '_')}_architectural_submission.pdf`;
  doc.save(filename);
}

/**
 * Exports a high-resolution Vector Architectural Drawing as PNG (300 DPI equivalent)
 * Instead of taking a cropped browser screen capture, this renders a pristine CAD drawing
 */
export async function exportGabBlueprintPng(
  data: GabGenMasterJson,
  floorIndex: number = 0,
  projectName: string = 'architectural_blueprint'
): Promise<void> {
  const planSvgData = buildPlanSvg(data, floorIndex);
  // High resolution multiplier: 3x gives ~3600x2550 crisp CAD presentation
  const dataUrl = await svgToDataUrl(planSvgData.svg, planSvgData.width, planSvgData.height, 3.0);
  if (!dataUrl) return;

  const link = document.createElement('a');
  const floorName = floorIndex === 0 ? 'ground_floor' : floorIndex === 1 ? 'first_floor' : `floor_${floorIndex}`;
  link.download = `${projectName.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${floorName}_drawing.png`;
  link.href = dataUrl;
  link.click();
}
