import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';

export default function ThreeBackground({ mousePos }) {
  const containerRef = useRef(null);
  const mouseRef = useRef({ x: 0, y: 0 });

  useEffect(() => {
    mouseRef.current = mousePos || { x: 0, y: 0 };
  }, [mousePos]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer;
    let animationId;

    try {
      const width = container.clientWidth || window.innerWidth;
      const height = container.clientHeight || window.innerHeight;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
      camera.position.set(0, 0, 14);

      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' });
      renderer.setSize(width, height);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      container.appendChild(renderer.domElement);

      // Lighting for crisp white & electric-blue metallic/glass shading
      const ambientLight = new THREE.AmbientLight(0xffffff, 1.3);
      scene.add(ambientLight);

      const electricLight = new THREE.PointLight(0x0066ff, 4.5, 40);
      electricLight.position.set(-6, 5, 8);
      scene.add(electricLight);

      const cyanLight = new THREE.PointLight(0x38bdf8, 3.8, 35);
      cyanLight.position.set(7, -4, 6);
      scene.add(cyanLight);

      const rimLight = new THREE.DirectionalLight(0xffffff, 1.4);
      rimLight.position.set(2, 8, 10);
      scene.add(rimLight);

      // Group for floating 3D tech elements
      const techGroup = new THREE.Group();
      scene.add(techGroup);

      // Shared materials
      const glassBlueMat = new THREE.MeshPhysicalMaterial({
        color: 0x0066ff,
        emissive: 0x0033aa,
        emissiveIntensity: 0.25,
        metalness: 0.15,
        roughness: 0.15,
        transparent: true,
        opacity: 0.26
      });

      const wireBlueMat = new THREE.MeshBasicMaterial({
        color: 0x0066ff,
        wireframe: true,
        transparent: true,
        opacity: 0.32
      });

      const wireCyanMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        wireframe: true,
        transparent: true,
        opacity: 0.35
      });

      const pearlWhiteMat = new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        metalness: 0.2,
        roughness: 0.12,
        transparent: true,
        opacity: 0.72
      });

      // 1. Orbital Gyroscope Rings around the Left Showcase Zone
      const ringGeo1 = new THREE.TorusGeometry(4.4, 0.035, 16, 120);
      const ring1 = new THREE.Mesh(ringGeo1, new THREE.MeshBasicMaterial({ color: 0x0066ff, transparent: true, opacity: 0.28 }));
      ring1.position.set(-3.8, 0, -2.5);
      ring1.rotation.set(Math.PI / 3.2, 0.4, 0);
      techGroup.add(ring1);

      const ringGeo2 = new THREE.TorusGeometry(5.3, 0.025, 16, 120);
      const ring2 = new THREE.Mesh(ringGeo2, new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.34 }));
      ring2.position.set(-3.8, 0, -2.5);
      ring2.rotation.set(-Math.PI / 3.8, -0.5, 0.3);
      techGroup.add(ring2);

      // 2. Floating 3D Polyhedra & Cubes
      const floatingMeshes = [];
      const shapes = [
        { geo: new THREE.IcosahedronGeometry(0.95, 0), pos: [-7.5, 3.6, -1.5], mat: wireBlueMat, speed: 0.55 },
        { geo: new THREE.IcosahedronGeometry(0.62, 0), pos: [-7.5, 3.6, -1.5], mat: glassBlueMat, speed: 0.55 },
        { geo: new THREE.OctahedronGeometry(0.85, 0), pos: [-0.8, -3.7, -1.0], mat: wireCyanMat, speed: 0.7 },
        { geo: new THREE.BoxGeometry(1.1, 1.1, 1.1), pos: [6.8, 3.8, -2.2], mat: wireBlueMat, speed: 0.45 },
        { geo: new THREE.BoxGeometry(0.68, 0.68, 0.68), pos: [6.8, 3.8, -2.2], mat: pearlWhiteMat, speed: 0.45 },
        { geo: new THREE.OctahedronGeometry(0.7, 0), pos: [7.4, -3.2, -1.4], mat: glassBlueMat, speed: 0.65 },
        { geo: new THREE.TorusKnotGeometry(0.55, 0.16, 64, 12), pos: [-1.2, 4.1, -2.6], mat: wireCyanMat, speed: 0.4 },
        { geo: new THREE.DodecahedronGeometry(0.65, 0), pos: [2.2, -4.2, -2.0], mat: wireBlueMat, speed: 0.5 }
      ];

      shapes.forEach((cfg, index) => {
        const mesh = new THREE.Mesh(cfg.geo, cfg.mat);
        mesh.position.set(...cfg.pos);
        mesh.userData = {
          baseY: cfg.pos[1],
          baseX: cfg.pos[0],
          phase: index * 1.15,
          speed: cfg.speed
        };
        techGroup.add(mesh);
        floatingMeshes.push(mesh);
      });

      // 3. 3D Floating Depth Particles
      const particleCount = 120;
      const particlePositions = new Float32Array(particleCount * 3);
      for (let i = 0; i < particleCount; i++) {
        particlePositions[i * 3] = (Math.random() - 0.5) * 26;
        particlePositions[i * 3 + 1] = (Math.random() - 0.5) * 16;
        particlePositions[i * 3 + 2] = (Math.random() - 0.5) * 10 - 2;
      }
      const particleGeo = new THREE.BufferGeometry();
      particleGeo.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
      const particleMat = new THREE.PointsMaterial({
        color: 0x0066ff,
        size: 0.085,
        transparent: true,
        opacity: 0.45
      });
      const particles = new THREE.Points(particleGeo, particleMat);
      scene.add(particles);

      const handleResize = () => {
        if (!container) return;
        const w = container.clientWidth || window.innerWidth;
        const h = container.clientHeight || window.innerHeight;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      };

      window.addEventListener('resize', handleResize);

      const clock = new THREE.Clock();
      const animate = () => {
        animationId = requestAnimationFrame(animate);
        const t = clock.getElapsedTime();

        // Smooth camera parallax responding to mouse
        const targetCamX = mouseRef.current.x * 0.9;
        const targetCamY = -mouseRef.current.y * 0.65;
        camera.position.x += (targetCamX - camera.position.x) * 0.045;
        camera.position.y += (targetCamY - camera.position.y) * 0.045;
        camera.lookAt(0, 0, 0);

        ring1.rotation.z = t * 0.18;
        ring1.rotation.y = 0.4 + Math.sin(t * 0.35) * 0.12;
        ring2.rotation.z = -t * 0.14;
        ring2.rotation.x = -Math.PI / 3.8 + Math.cos(t * 0.3) * 0.1;

        floatingMeshes.forEach((mesh) => {
          const { baseY, baseX, phase, speed } = mesh.userData;
          mesh.rotation.x = t * speed * 0.6 + phase;
          mesh.rotation.y = t * speed * 0.8 + phase;
          mesh.position.y = baseY + Math.sin(t * 1.1 + phase) * 0.32;
          mesh.position.x = baseX + Math.cos(t * 0.7 + phase) * 0.18;
        });

        particles.rotation.y = t * 0.025;
        particles.rotation.x = Math.sin(t * 0.15) * 0.03;

        renderer.render(scene, camera);
      };

      animate();

      return () => {
        cancelAnimationFrame(animationId);
        window.removeEventListener('resize', handleResize);
        if (renderer && renderer.domElement && container.contains(renderer.domElement)) {
          container.removeChild(renderer.domElement);
        }
        renderer?.dispose();
      };
    } catch {
      // Graceful fallback if WebGL is unavailable in headless/constrained environments
      return undefined;
    }
  }, []);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none"
    />
  );
}
