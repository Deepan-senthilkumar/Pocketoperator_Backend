import {
  resetCatalog,
  updateMenuItemForDev,
} from '../services/catalog.service.js';

export function createDevController({ config }) {
  return {
    async updateItem(req, res) {
      const item = await updateMenuItemForDev(req.params.id, req.validatedBody);
      res.status(200).json({
        success: true,
        data: { item },
      });
    },

    async reset(_req, res) {
      const result = await resetCatalog(config.catalogPath);
      res.status(200).json({
        success: true,
        data: result,
      });
    },
  };
}
