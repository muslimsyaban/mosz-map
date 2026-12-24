// Same list as the feature_type seed in supabase/schema.sql (a test keeps them equal).
export const TYPES = [
 {
  "code": "pengamatan",
  "label": "Pengamatan",
  "kind": "titik",
  "category": "dasar",
  "prefix": "P",
  "sort": 1,
  "fields": [
   {
    "key": "kondisi",
    "label": "Kondisi",
    "type": "text"
   },
   {
    "key": "lereng",
    "label": "Kategori lereng",
    "type": "choice",
    "options": [
     "Highwall",
     "Lowwall",
     "Sidewall",
     "Disposal",
     "Jalan"
    ]
   }
  ]
 },
 {
  "code": "failure",
  "label": "Lokasi failure",
  "kind": "titik",
  "category": "dasar",
  "prefix": "F",
  "sort": 2,
  "fields": [
   {
    "key": "jenis",
    "label": "Jenis failure",
    "type": "choice",
    "options": [
     "Bidang",
     "Baji",
     "Toppling",
     "Busur",
     "Rockfall"
    ]
   },
   {
    "key": "status",
    "label": "Status",
    "type": "choice",
    "options": [
     "Aktif",
     "Bergerak lambat",
     "Berhenti"
    ]
   },
   {
    "key": "lebar",
    "label": "Lebar",
    "type": "number",
    "unit": "m"
   },
   {
    "key": "tinggi",
    "label": "Tinggi",
    "type": "number",
    "unit": "m"
   },
   {
    "key": "volume",
    "label": "Perkiraan volume",
    "type": "number",
    "unit": "m³"
   }
  ]
 },
 {
  "code": "tension_crack",
  "label": "Tension crack",
  "kind": "titik",
  "category": "dasar",
  "prefix": "T",
  "sort": 3,
  "fields": [
   {
    "key": "bukaan",
    "label": "Bukaan",
    "type": "number",
    "unit": "cm"
   },
   {
    "key": "arah",
    "label": "Arah umum",
    "type": "text"
   },
   {
    "key": "beda_tinggi",
    "label": "Beda tinggi",
    "type": "number",
    "unit": "cm"
   }
  ]
 },
 {
  "code": "rembesan",
  "label": "Rembesan air",
  "kind": "titik",
  "category": "dasar",
  "prefix": "R",
  "sort": 4,
  "fields": [
   {
    "key": "debit",
    "label": "Debit perkiraan",
    "type": "choice",
    "options": [
     "Kecil",
     "Sedang",
     "Besar"
    ]
   },
   {
    "key": "warna",
    "label": "Air",
    "type": "choice",
    "options": [
     "Jernih",
     "Keruh"
    ]
   },
   {
    "key": "posisi",
    "label": "Posisi di lereng",
    "type": "choice",
    "options": [
     "Crest",
     "Face",
     "Toe"
    ]
   }
  ]
 },
 {
  "code": "culvert",
  "label": "Sumbatan culvert",
  "kind": "titik",
  "category": "dasar",
  "prefix": "C",
  "sort": 5,
  "fields": [
   {
    "key": "id_culvert",
    "label": "ID culvert",
    "type": "text"
   },
   {
    "key": "tersumbat",
    "label": "Tersumbat",
    "type": "number",
    "unit": "%"
   },
   {
    "key": "material",
    "label": "Material penyumbat",
    "type": "text"
   },
   {
    "key": "bersihkan",
    "label": "Perlu dibersihkan",
    "type": "choice",
    "options": [
     "Ya",
     "Tidak"
    ]
   }
  ]
 },
 {
  "code": "foto",
  "label": "Foto saja",
  "kind": "titik",
  "category": "dasar",
  "prefix": "FT",
  "sort": 6,
  "fields": []
 },
 {
  "code": "lain",
  "label": "Jenis lain",
  "kind": "titik",
  "category": "dasar",
  "prefix": "L",
  "sort": 7,
  "fields": [
   {
    "key": "keterangan",
    "label": "Keterangan",
    "type": "text"
   }
  ]
 },
 {
  "code": "rockmass",
  "label": "Rock mass",
  "kind": "titik",
  "category": "khusus",
  "prefix": "ST",
  "sort": 8,
  "fields": []
 },
 {
  "code": "material",
  "label": "Material good/bad",
  "kind": "titik",
  "category": "khusus",
  "prefix": "M",
  "sort": 9,
  "fields": [
   {
    "key": "kelas",
    "label": "Kelas",
    "type": "choice",
    "options": [
     "Good",
     "Bad"
    ]
   },
   {
    "key": "jenis",
    "label": "Jenis material",
    "type": "text"
   },
   {
    "key": "keterangan",
    "label": "Keterangan",
    "type": "text"
   }
  ]
 },
 {
  "code": "line_crack",
  "label": "Line crack",
  "kind": "garis",
  "category": "dasar",
  "prefix": "LC",
  "sort": 10,
  "fields": [
   {
    "key": "bukaan",
    "label": "Bukaan",
    "type": "number",
    "unit": "cm"
   },
   {
    "key": "beda_tinggi",
    "label": "Beda tinggi",
    "type": "number",
    "unit": "cm"
   }
  ]
 },
 {
  "code": "track",
  "label": "Track jalan",
  "kind": "garis",
  "category": "dasar",
  "prefix": "TR",
  "sort": 11,
  "fields": [
   {
    "key": "keterangan",
    "label": "Keterangan",
    "type": "text"
   }
  ]
 },
 {
  "code": "batas",
  "label": "Batas area",
  "kind": "garis",
  "category": "dasar",
  "prefix": "BA",
  "sort": 12,
  "fields": [
   {
    "key": "keterangan",
    "label": "Keterangan",
    "type": "text"
   }
  ]
 },
 {
  "code": "garis_lain",
  "label": "Garis lain",
  "kind": "garis",
  "category": "dasar",
  "prefix": "GL",
  "sort": 13,
  "fields": [
   {
    "key": "keterangan",
    "label": "Keterangan",
    "type": "text"
   }
  ]
 },
 {
  "code": "gwl",
  "label": "GWL piezometer",
  "kind": "instrumen",
  "category": "khusus",
  "prefix": "NGP",
  "sort": 20,
  "fields": []
 },
{
  "code": "drainhole",
  "label": "Debit drainhole",
  "kind": "instrumen",
  "category": "khusus",
  "prefix": "NGD",
  "sort": 21,
  "fields": []
 },
{
  "code": "crack",
  "label": "Crack meter",
  "kind": "instrumen",
  "category": "khusus",
  "prefix": "CM",
  "sort": 22,
  "fields": []
 }
];
