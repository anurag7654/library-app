// character.js — articulated stylized 3rd-person player avatar customized
// for student, teacher, or librarian/admin roles. Supports smooth walk/run
// animation and visibly carries picked real 3D books stacked in both arms.

import * as THREE from 'three';

const ROLE_STYLES = {
  student: {
    jacket: '#702738',   // FOLIO wine
    accent: '#d8f078',   // lime trim
    pants: '#2c3240',
    hair: '#2b1e16',
    bag: '#8c5a32',
  },
  teacher: {
    jacket: '#2c5243',   // tweed forest green
    accent: '#e2c478',   // antique gold
    pants: '#3a342e',
    hair: '#3e2d24',
    bag: '#523424',
  },
  admin: {
    jacket: '#201f1d',   // charcoal waistcoat
    accent: '#d8f078',   // lime lanyard
    pants: '#282625',
    hair: '#251a14',
    bag: '#702738',
  },
};

export function createPlayerCharacter(role = 'student') {
  const style = ROLE_STYLES[role] || ROLE_STYLES.student;
  const root = new THREE.Group();

  const skinMat = new THREE.MeshStandardMaterial({ color: '#e9c39e', roughness: 0.72 });
  const jacketMat = new THREE.MeshStandardMaterial({ color: style.jacket, roughness: 0.74 });
  const accentMat = new THREE.MeshStandardMaterial({ color: style.accent, roughness: 0.55 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: style.pants, roughness: 0.8 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: '#1b1815', roughness: 0.65 });
  const hairMat = new THREE.MeshStandardMaterial({ color: style.hair, roughness: 0.85 });
  const bagMat = new THREE.MeshStandardMaterial({ color: style.bag, roughness: 0.78 });

  // Shadow anchor ring beneath player feet so spatial placement feels grounded
  const feetRing = new THREE.Mesh(
    new THREE.RingGeometry(0.32, 0.42, 24),
    new THREE.MeshBasicMaterial({
      color: '#d8f078',
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
    })
  );
  feetRing.rotation.x = -Math.PI / 2;
  feetRing.position.y = 0.025;
  root.add(feetRing);

  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  // Legs
  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.14, 0.72, 0);
  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.14, 0.72, 0);

  const legGeo = new THREE.BoxGeometry(0.2, 0.62, 0.22);
  const shoeGeo = new THREE.BoxGeometry(0.21, 0.14, 0.3);

  for (const pivot of [leftLegPivot, rightLegPivot]) {
    const leg = new THREE.Mesh(legGeo, pantsMat);
    leg.position.y = -0.31;
    leg.castShadow = true;
    pivot.add(leg);

    const shoe = new THREE.Mesh(shoeGeo, shoeMat);
    shoe.position.set(0, -0.64, 0.045);
    shoe.castShadow = true;
    pivot.add(shoe);
    bodyPivot.add(pivot);
  }

  // Torso (faces +Z in local coordinates)
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.66, 0.3), jacketMat);
  torso.position.y = 1.05;
  torso.castShadow = true;
  torso.receiveShadow = true;
  bodyPivot.add(torso);

  // Front scarf / collar / lanyard accent
  const chestStripe = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.44, 0.04), accentMat);
  chestStripe.position.set(0, 1.12, 0.155);
  bodyPivot.add(chestStripe);

  // Backpack / satchel on back (-Z)
  const bag = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.44, 0.18), bagMat);
  bag.position.set(0, 1.08, -0.22);
  bag.castShadow = true;
  bodyPivot.add(bag);

  const bagClasp = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.08, 0.03), accentMat);
  bagClasp.position.set(0, 1.14, -0.32);
  bodyPivot.add(bagClasp);

  // Head
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 1.58, 0);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 18, 16), skinMat);
  head.castShadow = true;
  headPivot.add(head);

  const hair = new THREE.Mesh(
    new THREE.SphereGeometry(0.232, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
    hairMat
  );
  hair.position.y = 0.035;
  headPivot.add(hair);

  // Eyes facing +Z
  const eyeMat = new THREE.MeshBasicMaterial({ color: '#1b1917' });
  for (const ex of [-0.075, 0.075]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 8), eyeMat);
    eye.position.set(ex, 0.015, 0.2);
    headPivot.add(eye);
  }
  bodyPivot.add(headPivot);

  // Arms
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.34, 1.32, 0);
  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.34, 1.32, 0);

  const armGeo = new THREE.BoxGeometry(0.15, 0.52, 0.16);
  const handGeo = new THREE.SphereGeometry(0.075, 10, 8);
  for (const pivot of [leftArmPivot, rightArmPivot]) {
    const arm = new THREE.Mesh(armGeo, jacketMat);
    arm.position.y = -0.22;
    arm.castShadow = true;
    pivot.add(arm);

    const hand = new THREE.Mesh(handGeo, skinMat);
    hand.position.y = -0.5;
    pivot.add(hand);
    bodyPivot.add(pivot);
  }

  // Carried book stack anchor held in front of chest (+Z)
  const carryAnchor = new THREE.Group();
  carryAnchor.position.set(0, 0.96, 0.44);
  bodyPivot.add(carryAnchor);

  let walkPhase = 0;

  return {
    root,
    carryAnchor,
    bodyPivot,
    update(dt, speed, isCarrying) {
      const moving = speed > 0.08;
      if (moving) {
        walkPhase += dt * (4.2 + speed * 1.45);
        const swing = Math.min(speed / 5.2, 1.15) * 0.62;
        leftLegPivot.rotation.x = Math.sin(walkPhase) * swing;
        rightLegPivot.rotation.x = -Math.sin(walkPhase) * swing;
        bodyPivot.position.y = Math.abs(Math.sin(walkPhase)) * 0.05;

        if (isCarrying) {
          leftArmPivot.rotation.x = THREE.MathUtils.lerp(leftArmPivot.rotation.x, -1.08, 0.18);
          rightArmPivot.rotation.x = THREE.MathUtils.lerp(rightArmPivot.rotation.x, -1.08, 0.18);
          leftArmPivot.rotation.z = THREE.MathUtils.lerp(leftArmPivot.rotation.z, -0.22, 0.18);
          rightArmPivot.rotation.z = THREE.MathUtils.lerp(rightArmPivot.rotation.z, 0.22, 0.18);
        } else {
          leftArmPivot.rotation.x = -Math.sin(walkPhase) * swing * 0.9;
          rightArmPivot.rotation.x = Math.sin(walkPhase) * swing * 0.9;
          leftArmPivot.rotation.z = THREE.MathUtils.lerp(leftArmPivot.rotation.z, 0, 0.18);
          rightArmPivot.rotation.z = THREE.MathUtils.lerp(rightArmPivot.rotation.z, 0, 0.18);
        }
      } else {
        walkPhase += dt * 1.8;
        const idleBreath = Math.sin(walkPhase) * 0.014;
        bodyPivot.position.y = idleBreath;
        leftLegPivot.rotation.x = THREE.MathUtils.lerp(leftLegPivot.rotation.x, 0, 0.2);
        rightLegPivot.rotation.x = THREE.MathUtils.lerp(rightLegPivot.rotation.x, 0, 0.2);

        if (isCarrying) {
          leftArmPivot.rotation.x = THREE.MathUtils.lerp(leftArmPivot.rotation.x, -1.08 + idleBreath, 0.16);
          rightArmPivot.rotation.x = THREE.MathUtils.lerp(rightArmPivot.rotation.x, -1.08 + idleBreath, 0.16);
          leftArmPivot.rotation.z = THREE.MathUtils.lerp(leftArmPivot.rotation.z, -0.22, 0.16);
          rightArmPivot.rotation.z = THREE.MathUtils.lerp(rightArmPivot.rotation.z, 0.22, 0.16);
        } else {
          leftArmPivot.rotation.x = THREE.MathUtils.lerp(leftArmPivot.rotation.x, 0, 0.16);
          rightArmPivot.rotation.x = THREE.MathUtils.lerp(rightArmPivot.rotation.x, 0, 0.16);
          leftArmPivot.rotation.z = THREE.MathUtils.lerp(leftArmPivot.rotation.z, 0, 0.16);
          rightArmPivot.rotation.z = THREE.MathUtils.lerp(rightArmPivot.rotation.z, 0, 0.16);
        }
      }
    },
  };
}
