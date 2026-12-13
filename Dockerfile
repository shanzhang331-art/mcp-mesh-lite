FROM node:22-alpine
WORKDIR /app
COPY --chown=node:node src ./src
COPY --chown=node:node examples ./examples
RUN mkdir -p /app/state && chown node:node /app/state
ENV MESH_STATE_DIR=/app/state
USER node
EXPOSE 8765
CMD ["node", "src/mesh.mjs", "--config", "examples/mesh.json", "--http", "--host", "0.0.0.0", "--port", "8765"]
