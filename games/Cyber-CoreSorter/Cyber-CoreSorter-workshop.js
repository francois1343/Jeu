"use strict";

const SORTER_COLLECTION_KEY = "francis_arcade_cyber_core_sorter_collection";
const SORTER_COLLECTION = {
  shell: {
    name: "Coques",
    items: [
      { id: "original", name: "Émail d’atelier", images: ["core-cyan.png", "core-magenta.png"] },
      { id: "racer", name: "Course", images: ["racer-cyan.png", "racer-magenta.png"], goal: { metric: "sorts", target: 5, label: "Trier 5 bombes dans une partie" } },
    ],
  },
  effect: {
    name: "Explosions",
    items: [
      { id: "sparks", name: "Étincelles" },
      { id: "pulse", name: "Ondes", goal: { metric: "level", target: 2, label: "Atteindre le niveau 2" } },
    ],
  },
  theme: {
    name: "Décors",
    items: [
      { id: "workshop", name: "Atelier de cuivre", images: ["arena-workshop.jpg"] },
      { id: "forge", name: "Forge", images: ["arena-forge.jpg"], goal: { metric: "purge", target: 1, label: "Purger un silo" } },
    ],
  },
};

class SorterWorkshop {
  constructor(root, load, save) {
    this.root = root;
    this.load = load;
    this.save = save;
    this.dialog = document.getElementById("collection-dialog");
    this.counter = document.getElementById("collection-count");
    this.cards = [];
    this.equipment = {};
    const stored = load(SORTER_COLLECTION_KEY);
    this.progress = {
      sorts: Math.max(0, Number(stored?.progress?.sorts) || 0),
      level: Math.max(1, Number(stored?.progress?.level) || 1),
      purge: Math.max(0, Number(stored?.progress?.purge) || 0),
    };

    const content = document.getElementById("collection-items");
    for (const [category, group] of Object.entries(SORTER_COLLECTION)) {
      const selected = group.items.find((item) => item.id === stored?.equipment?.[category] && this.isUnlocked(item));
      this.equipment[category] = selected?.id ?? group.items[0].id;
      const heading = document.createElement("h3");
      heading.textContent = group.name;
      const options = document.createElement("div");
      options.className = "collection-options";
      group.items.forEach((item) => options.append(this.buildCard(category, item)));
      content.append(heading, options);
    }

    document.getElementById("btn-collection").addEventListener("click", () => this.dialog.showModal());
    document.getElementById("btn-close-collection").addEventListener("click", () => this.dialog.close());
    this.dialog.addEventListener("click", (event) => {
      if (event.target === this.dialog) this.dialog.close();
    });
    this.applyEquipment();
    this.refresh();
  }
  isUnlocked(item) {
    return !item.goal || this.progress[item.goal.metric] >= item.goal.target;
  }
  buildCard(category, item) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "collection-option";
    card.dataset.item = item.id;
    const preview = document.createElement("span");
    preview.setAttribute("aria-hidden", "true");
    preview.className = `collection-preview preview-${category} preview-${item.id}`;
    item.images?.forEach((source) => {
      const image = document.createElement("img");
      image.alt = ""; image.loading = "lazy"; image.src = `assets/${source}`;
      preview.append(image);
    });
    const name = document.createElement("strong");
    name.textContent = item.name;
    const status = document.createElement("small");
    card.append(preview, name, status);
    card.addEventListener("click", () => {
      if (!this.isUnlocked(item)) return;
      this.equipment[category] = item.id;
      this.persist(category);
      this.applyEquipment();
      this.refresh();
    });
    this.cards.push({ category, item, card, status });
    return card;
  }
  advance(metric, value) {
    const achievement = this.cards.find(({ item }) => item.goal?.metric === metric)?.item;
    if (!achievement || this.isUnlocked(achievement) || value <= this.progress[metric]) return false;
    this.progress[metric] = Math.min(value, achievement.goal.target);
    this.persist();
    this.refresh();
    return this.isUnlocked(achievement);
  }
  persist(changedCategory) {
    const stored = this.load(SORTER_COLLECTION_KEY);
    for (const metric of Object.keys(this.progress)) {
      this.progress[metric] = Math.max(this.progress[metric], Number(stored?.progress?.[metric]) || 0);
    }
    const equipment = { ...this.equipment };
    for (const [category, group] of Object.entries(SORTER_COLLECTION)) {
      if (category === changedCategory) continue;
      const saved = group.items.find((item) => item.id === stored?.equipment?.[category] && this.isUnlocked(item));
      if (saved) equipment[category] = saved.id;
    }
    this.save(SORTER_COLLECTION_KEY, { equipment, progress: this.progress });
  }
  applyEquipment() {
    this.root.dataset.theme = this.equipment.theme;
    const shell = SORTER_COLLECTION.shell.items.find((item) => item.id === this.equipment.shell);
    this.root.querySelectorAll("[data-core-sprite]").forEach((image) => {
      const index = image.dataset.coreSprite === "cyan" ? 0 : 1;
      image.src = `assets/${shell.images[index]}`;
    });
  }
  refresh() {
    let unlocked = 0;
    for (const { category, item, card, status } of this.cards) {
      const available = this.isUnlocked(item);
      const selected = this.equipment[category] === item.id;
      card.disabled = !available;
      card.setAttribute("aria-pressed", String(selected));
      status.textContent = available ? (selected ? "Équipé" : "Choisir") : item.goal.label;
      if (available) unlocked++;
    }
    this.counter.textContent = `${unlocked}/${this.cards.length}`;
  }
}
