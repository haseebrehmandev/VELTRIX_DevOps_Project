# VELTRIX — Team & Task Management MVP

VELTRIX is a lightweight team workspace for creating tasks, assigning owners and tracking progress.

## Features
- Create and delete tasks
- Assign tasks to team members
- Update status: Todo, In Progress, Completed
- Dashboard counters
- Health endpoint: `/health`
- Prometheus metrics: `/metrics`

## Run locally
Requires Node.js 22+. Copy `.env.example` to `.env` and fill in your Supabase values first.
```bash
npm install
npm start
```
Open http://localhost:3000

## Run with Docker Compose
```bash
docker compose up --build
```
- App: http://localhost:3000
- Prometheus: http://localhost:9090
- Grafana: http://localhost:3001 (default local demo login: admin / veltrix-change-me)

## Kubernetes
Update the image in `k8s/deployment.yaml` to your GHCR image, then:
```bash
kubectl apply -f k8s/deployment.yaml
kubectl get pods
kubectl get services
```

## CI/CD
`.github/workflows/cicd.yml` runs syntax checks and tests, builds the Docker image, scans it with Trivy, and pushes it to GHCR on pushes to `main`. Kubernetes deployment requires a cluster and a configured `KUBECONFIG` GitHub secret; see the commented deploy job.

## Team contributions
- Member 1: application UI, API and functional testing
- Member 2: Docker, Kubernetes and GitHub Actions
- Both: monitoring, documentation and demo

## Version
The app version is available at `/health`. Change `APP_VERSION` for the live CI/CD verification demo.
