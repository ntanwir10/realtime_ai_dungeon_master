// Each image has its own tag: sharing one made the backend and frontend overwrite each other.
variable "TAG" {
  default = "latest"
}

// Default: build both images into the local Docker image store
group "default" {
  targets = ["backend-local", "frontend-local"]
}

// Multi-platform builds of both images
group "all" {
  targets = ["backend-all", "frontend-all"]
}

// Backend targets
target "backend" {
  context    = "./backend"
  dockerfile = "Dockerfile"
  target     = "runner"
  tags       = ["realtime-ai-dungeon-master-backend:${TAG}"]
}

target "backend-local" {
  inherits = ["backend"]
  output   = ["type=docker"]
}

target "backend-all" {
  inherits  = ["backend"]
  platforms = ["linux/amd64", "linux/arm64"]
}

// Frontend targets
target "frontend" {
  context    = "./frontend"
  dockerfile = "Dockerfile"
  target     = "production"
  tags       = ["realtime-ai-dungeon-master-frontend:${TAG}"]
}

target "frontend-local" {
  inherits = ["frontend"]
  output   = ["type=docker"]
}

target "frontend-all" {
  inherits  = ["frontend"]
  platforms = ["linux/amd64", "linux/arm64"]
}
