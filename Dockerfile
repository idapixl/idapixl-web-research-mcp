# Build stage
FROM apify/actor-node:22 AS builder

# Check preinstalled packages
RUN npm ls @crawlee/core apify puppeteer playwright || true

# Copy package files first for layer caching
COPY --chown=myuser:myuser package*.json ./

# Install all dependencies (including dev for build)
RUN npm install --include=dev --audit=false

# Copy source
COPY --chown=myuser:myuser . ./

# Build TypeScript
RUN npm run build

# ---

# Production stage
FROM apify/actor-node:22

# Copy package files
COPY --chown=myuser:myuser package*.json ./

# Install production dependencies only
RUN npm --quiet set progress=false \
    && npm install --omit=dev --omit=optional \
    && echo "Installed packages:" \
    && (npm list --omit=dev --all || true) \
    && echo "Node.js version:" \
    && node --version \
    && echo "NPM version:" \
    && npm --version \
    && rm -rf ~/.npm

# Copy compiled JS from builder
COPY --from=builder --chown=myuser:myuser /usr/src/app/dist ./dist

# Copy the rest (actor config, etc.)
COPY --chown=myuser:myuser . ./

CMD ["node", "dist/main.js"]
