// Desktop Step 2 from the bid's row in the bid details Google Sheet (see
// useParticipatePrefill). The sheet says what the bid asks for ("16 GB or
// higher", "20.91" - 22.83""); each field gets the lowest listed option that
// meets it, so the user only checks and adjusts. A field the sheet says
// nothing about is left empty for the user to choose.
// The option lists come from DesktopConfig (passed in, to avoid a circular import).

const text = (row, heading) => String(row?.[heading] ?? "").trim();
const lower = (value) => value.toLowerCase();

function processor(row, PROCESSORS) {
  const wanted = `${text(row, "Processor (Intel / AMD)")} ${text(row, "Processor Description")}`;
  // "Intel Core i5-12400 / AMD Ryzen 5 5600G": the first model the sheet names.
  const models = [...wanted.matchAll(/\b(i[3579])[- ]?(\d{5})\b|Ryzen\s*(\d)\s*(\d{4}G)\b|Ultra\s*(\d)\s*(\d{3}K?)\b/gi)];
  for (const match of models) {
    const name = match[1] ? `Intel Core ${match[1].toLowerCase()} ${match[2]}`
      : match[3] ? `AMD Ryzen ${match[3]} ${match[4].toUpperCase()}`
        : `Ultra ${match[5]} ${match[6].toUpperCase()}`;
    const found = PROCESSORS.find((item) => item.name.toLowerCase() === name.toLowerCase());
    if (found) return found.name;
  }
  return "";
}

function ram(row) {
  const value = lower(text(row, "Ram"));
  const size = Number(value.match(/(\d+)\s*gb/)?.[1]);
  if (!size) return "";
  const ddr5 = value.includes("ddr5") && !value.includes("ddr4");
  const pick = [8, 16, 32].find((option) => option >= size);
  if (!pick) return ddr5 ? "32GB DDR5 4800 2" : "32GB DDR4 3200 x 2";
  return ddr5 ? `${pick}GB DDR5 4800` : `${pick}GB DDR4 3200`;
}

function hdd(row) {
  const value = lower(text(row, "Hard Disk Drive"));
  if (!value || value.includes("not required") || value.startsWith("optional")) return "None";
  if (/\b2\s*tb/.test(value)) return "2 TB";
  if (/\b1\s*tb|\b500\s*gb/.test(value)) return "1 TB";
  return "";
}

function ssd(value) {
  const spec = lower(value);
  if (!spec || spec.startsWith("optional") || spec.includes("not required")) return "None";
  const nvme = !spec.includes("sata");
  const gb = /(\d+(?:\.\d+)?)\s*tb/.test(spec) ? Number(spec.match(/(\d+(?:\.\d+)?)\s*tb/)[1]) * 1000 : Number(spec.match(/(\d+)\s*gb/)?.[1]);
  if (!gb) return "";
  const sizes = [[128, "128 GB"], [256, "256 GB"], [512, "512 GB"], [1000, "1TB"]];
  // 500 GB asks for the 512 GB class.
  const size = sizes.find(([limit]) => limit >= gb || (gb === 500 && limit === 512));
  if (!size) return "";
  return `${size[1]} ${nvme ? "NVMe" : "SATA"}`;
}

function os(row) {
  const value = lower(text(row, "OS"));
  if (!value) return "";
  if (value.includes("professional") || /\bpro\b/.test(value)) return "Windows 11 Professional";
  if (value.includes("home")) return "Windows 11 Home";
  if (value.includes("dos")) return "DOS";
  if (value.includes("linux")) return "Linux";
  return "";
}

function dvd(row) {
  const value = lower(text(row, "DVD"));
  if (!value || value.startsWith("no")) return "None";
  return "Yes";
}

function wifi(row) {
  const value = lower(text(row, "Wi-Fi Bluetooth"));
  if (!value || /slot:\s*0/.test(value)) return "None";
  if (value.includes("wi-fi 6") || value.includes("wifi 6")) return "Wi-Fi 6 5.0 Bluetooth";
  return "";
}

function monitor(row, MONITORS) {
  const value = lower(text(row, "Monitor"));
  if (!value) return "";
  if (value.startsWith("no monitor")) return "None";
  const sizes = [...value.matchAll(/(\d{2}(?:\.\d+)?)\s*"/g)].map((match) => Number(match[1]));
  if (!sizes.length) return "";
  const from = sizes[0];
  const to = sizes.length > 1 && !value.includes("or larger") ? sizes[1] : 99;
  const withDp = /display\s*port|\bdp\b/.test(value);
  const fits = MONITORS
    .map((item) => ({ ...item, size: Number(item.name.match(/^(\d+(?:\.\d+)?)/)?.[1]) }))
    .filter((item) => item.size >= from && item.size <= to)
    .filter((item) => (withDp ? /\bDP\b/.test(item.name) : true));
  const pick = fits.sort((a, b) => a.size - b.size || a.price - b.price)[0];
  return pick?.name || "";
}

function cabinet(row) {
  const value = lower(text(row, "Cabinet"));
  if (value.includes("sff")) return "SFF";
  if (value.includes("tower")) return "Tower";
  return "";
}

function keyboard(row) {
  const value = lower(text(row, "Keyboard & Mouse"));
  if (!value) return "";
  if (value.includes("wireless") && !value.includes("wired")) return "Keyboard & Mouse Wireless";
  return "Keyboard & Mouse Wired";
}

function warranty(row) {
  const years = Number(lower(text(row, "Warranty")).match(/(\d)\s*year/)?.[1]);
  return years >= 1 && years <= 7 ? `${years} Year` : "";
}

// "28/12/2026" or "2026-12-28 10:00:00" -> "2026-12-28" for a date input.
function dateValue(value) {
  const raw = String(value || "").trim();
  const dmy = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : "";
}

function motherboard(row, processorName) {
  const named = text(row, "Motherboard (Intel / AMD)");
  if (named) return named;
  const spec = lower(`${text(row, "Motherboard Description")} ${text(row, "Ram")}`);
  const ddr5 = spec.includes("ddr5") && !spec.includes("ddr4");
  if (/amd/i.test(processorName)) {
    return /8500G|9300G/.test(processorName) ? "AMD B650, DDR5, 4 USB 2.0, 2 USB 3.0, PCI16*2, PCI4*2" : "AMD A520, 4 USB 2.0, 2 USB 3.0, PCI16*1, PCI4*1";
  }
  if (/ultra/i.test(processorName)) return "H810 With DDR5 DP, HDMI, USB 3.1 -2, USB 2.0 -6 PCI16-1 PCI-1, M.2 -1";
  if (!processorName) return "";
  // A discrete TPM, Type C, DP or more DIMM slots needs the Q670 board.
  if (/discrete tpm|type c|\bdp\b|display\s*port|4\+? dimm|usb 3\.2 gen 1 type a: [3-9]/.test(spec) || ddr5) {
    const dimm = /4\+? dimm/.test(spec) ? "4 DIMM" : "2 DIMM";
    return `Q670 ${ddr5 ? "DDR5" : "DDR4"} ${dimm}, PCI X 16- 1 PCI 4 X2, M.2 2, 4 USB 2.0, 4 USB 3.0 TYPE C 1, VGA, HDMI`;
  }
  return "H610, PCI X 16- 1 PCI 4 X1, M.2 1, 4 USB 2.0, 2USB 3.0, VGA, HDMI";
}

export function desktopConfigFromSheet(row, { PROCESSORS, MONITORS }) {
  const processorName = processor(row, PROCESSORS);
  const epbg = text(row, "EPBG (%)");
  const hddReturn = lower(text(row, "HDD Return Option"));
  return {
    processor: processorName,
    // The bid's own words, kept when no listed processor matches.
    pro_descp: processorName ? "" : text(row, "Processor Description"),
    ram: ram(row),
    hdd: hdd(row),
    ssd: ssd(text(row, "SSD 1")),
    ssd2: ssd(text(row, "SSD 2")),
    gp: text(row, "Graphics Description"),
    software1: text(row, "Additional Software"),
    os: os(row),
    dvd: dvd(row),
    wifi: wifi(row),
    monitor: monitor(row, MONITORS),
    cabinet: cabinet(row),
    keyboard: keyboard(row),
    warranty: warranty(row),
    start_date: dateValue(text(row, "Bid Start Date")),
    date: dateValue(text(row, "Bid End Date")),
    epbg,
    hddreturnable: hddReturn.startsWith("no") || hddReturn === "none" ? "None" : hddReturn ? "Yes" : "",
    motherboard: motherboard(row, processorName),
    motherboard_descp: text(row, "Motherboard Description"),
  };
}
