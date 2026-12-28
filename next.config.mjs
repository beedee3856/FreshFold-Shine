const security = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "geolocation=(self), camera=(self), microphone=()" },
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
  { key: "Content-Security-Policy", value: [
    "default-src 'self'", `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "production" ? "" : " 'unsafe-eval'"}`, "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://*.tile.openstreetmap.org", "connect-src 'self'", "frame-src https://maps.google.com https://www.google.com", "object-src 'none'", "base-uri 'self'", "form-action 'self'",
    ...(process.env.ALLOW_FRAMING === "true" ? [] : ["frame-ancestors 'self'"]),
  ].join("; ") },
];
/** @type {import('next').NextConfig} */
export default {
  serverExternalPackages: [
    "bcryptjs",
    "pdfkit",
    "exceljs",
    "bwip-js",
    "pg",
    "pg-connection-string",
    "pgpass",
    "split2",
    "nodemailer",
    "crypto",
    "fs",
    "path",
    "stream",
    "util",
    "util/types",
    "string_decoder",
    "dns",
    "net",
    "tls",
    "http",
    "https",
    "events",
    "buffer",
  ],
  poweredByHeader: false,
  webpack(config, { isServer }) {
    if (isServer) {
      config.externals = config.externals || [];
      for (const name of [
        "crypto", "dns", "fs", "path", "stream", "util", "util/types", "string_decoder",
        "net", "tls", "http", "https", "events", "buffer",
      ]) {
        config.externals.push({ [name]: `commonjs ${name}` });
      }
    }
    return config;
  },
  allowedDevOrigins: ["*.e2b.app"],
  eslint: { ignoreDuringBuilds: true },
  async headers() { return [{ source: "/:path*", headers: security }]; },
};
