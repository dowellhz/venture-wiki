const {
  createUsCompanyRadarAdminService,
  ...rest
} = require("./admin-service.js");

module.exports = {
  createUsCompanyRadarService: createUsCompanyRadarAdminService,
  createUsCompanyRadarAdminService,
  ...rest
};
