const express = require('express');
const { requestRegistration, resendCode } = require('../controllers/registrationController');
const { protectAuth } = require('../middleware/authCapacity');

const router = express.Router();

router.post('/request', protectAuth('registration'), requestRegistration);
router.post('/resend', resendCode);

module.exports = router;
