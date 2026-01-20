const asyncHandler = require("express-async-handler");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const SchoolAdmin = require("../models/webapp-models/schoolAdminModel");
const Admin = require("../models/webapp-models/adminModel");
const generateToken = require("../utils/generateToken");
const sendEmail = require("../utils/mailer");
const { createAdminNotification } = require("./adminNotificationController");

// Import assessment models
const AssessmentUpload = require("../models/webapp-models/assessmentuploadformModel");
const SatAssessment = require("../models/webapp-models/satAssessmentModel");

// POST /api/school-admin/register
const registerSchoolAdmin = asyncHandler(async (req, res) => {
  const { schoolName, city, email, password } = req.body;

  if (!schoolName || !city || !email || !password) {
    return res
      .status(400)
      .json({ message: "Please fill all required fields." });
  }

  const existing = await SchoolAdmin.findOne({ email });
  if (existing) {
    return res.status(400).json({ message: "School admin already exists." });
  }

  // Generate unique schoolId
  const generateSchoolId = () => {
    const namePart = schoolName
      .replace(/[^a-zA-Z0-9]/g, '')
      .substring(0, 4)
      .toUpperCase();
    const randomPart = Math.floor(1000 + Math.random() * 9000);
    return `${namePart}${randomPart}`;
  };

  // Check if schoolId already exists
  let schoolId;
  let attempts = 0;
  let isUnique = false;
  
  while (!isUnique && attempts < 10) {
    schoolId = generateSchoolId();
    const existingWithSchoolId = await SchoolAdmin.findOne({ schoolId });
    if (!existingWithSchoolId) {
      isUnique = true;
    }
    attempts++;
  }

  if (!isUnique) {
    return res.status(500).json({ 
      message: "Could not generate unique school ID. Please try again." 
    });
  }

  const schoolAdmin = await SchoolAdmin.create({
    schoolName,
    city,
    email,
    password,
    schoolId,
    role: "schoolAdmin",
    status: "pending",
    isAdminApproved: false,
  });

  // Notify platform admin
  try {
    const platformAdmin = await Admin.findOne();

    if (platformAdmin) {
      await createAdminNotification(platformAdmin._id, {
        type: "school_admin_request",
        title: "New School Registration",
        message: `${schoolAdmin.schoolName} (${schoolAdmin.email}) from ${schoolAdmin.city} has requested a School Admin account.`,
        data: {
          schoolAdminId: schoolAdmin._id,
          schoolId: schoolAdmin.schoolId,
          email: schoolAdmin.email,
          schoolName: schoolAdmin.schoolName,
          city: schoolAdmin.city,
        },
        priority: "high",
      });
    }
  } catch (error) {
    console.error("Error creating school admin notification:", error);
  }

  return res.status(201).json({
    message:
      "School Admin registered successfully. Please wait for platform admin approval.",
    schoolAdmin: {
      _id: schoolAdmin._id,
      schoolId: schoolAdmin.schoolId,
      schoolName: schoolAdmin.schoolName,
      email: schoolAdmin.email,
      status: schoolAdmin.status,
    },
  });
});

// POST /api/school-admin/login
const authSchoolAdmin = asyncHandler(async (req, res) => {
  const { email, password } = req.body;

  const schoolAdmin = await SchoolAdmin.findOne({ email });

  if (!schoolAdmin) {
    return res.status(400).json({ message: "Invalid Email or Password!" });
  }

  if (schoolAdmin.status === "pending") {
    return res
      .status(403)
      .json({ message: "Your account is awaiting platform admin approval." });
  }

  if (schoolAdmin.status === "rejected") {
    return res
      .status(403)
      .json({ 
        message: `Your registration has been rejected. ${schoolAdmin.rejectionReason ? `Reason: ${schoolAdmin.rejectionReason}` : ''}` 
      });
  }

  if (schoolAdmin.status === "inactive") {
    return res
      .status(403)
      .json({ message: "Your account has been deactivated." });
  }

  if (await schoolAdmin.matchPassword(password)) {
    res.json({
      _id: schoolAdmin._id,
      schoolId: schoolAdmin.schoolId,
      schoolName: schoolAdmin.schoolName,
      city: schoolAdmin.city,
      email: schoolAdmin.email,
      role: schoolAdmin.role,
      status: schoolAdmin.status,
      isAdminApproved: schoolAdmin.isAdminApproved,
      token: generateToken(schoolAdmin._id),
    });
  } else {
    return res.status(400).json({ message: "Invalid Email or Password!" });
  }
});

// GET /api/school-admin/profile
const getSchoolAdminProfile = asyncHandler(async (req, res) => {
  const schoolAdmin = await SchoolAdmin.findById(req.user._id).select("-password -resetOtpCode -resetOtpExpire");
  
  if (!schoolAdmin) {
    return res.status(404).json({ message: "School Admin not found" });
  }

  res.json({
    success: true,
    profile: schoolAdmin.toProfileJSON ? schoolAdmin.toProfileJSON() : schoolAdmin
  });
});

// PUT /api/school-admin/profile
const updateSchoolAdminProfile = asyncHandler(async (req, res) => {
  const schoolAdmin = await SchoolAdmin.findById(req.user._id);
  
  if (!schoolAdmin) {
    return res.status(404).json({ message: "School Admin not found" });
  }

  // Fields that can be updated
  const updatableFields = {
    schoolName: req.body.schoolName,
    address: req.body.address,
    city: req.body.city,
    state: req.body.state,
    pincode: req.body.pincode,
    contactNumber: req.body.contactNumber,
    principalName: req.body.principalName,
    website: req.body.website,
    establishedYear: req.body.establishedYear,
    schoolType: req.body.schoolType,
    boardAffiliation: req.body.boardAffiliation,
    totalStudents: req.body.totalStudents,
    totalTeachers: req.body.totalTeachers,
    classes: req.body.classes,
    streams: req.body.streams,
  };

  // Remove undefined fields
  Object.keys(updatableFields).forEach(key => {
    if (updatableFields[key] !== undefined) {
      schoolAdmin[key] = updatableFields[key];
    }
  });

  // Update lastUpdated timestamp
  schoolAdmin.lastUpdated = Date.now();

  const updatedSchoolAdmin = await schoolAdmin.save();

  // Prepare response
  const responseData = {
    _id: updatedSchoolAdmin._id,
    schoolId: updatedSchoolAdmin.schoolId,
    schoolName: updatedSchoolAdmin.schoolName,
    schoolCode: updatedSchoolAdmin.schoolCode,
    address: updatedSchoolAdmin.address,
    city: updatedSchoolAdmin.city,
    state: updatedSchoolAdmin.state,
    pincode: updatedSchoolAdmin.pincode,
    email: updatedSchoolAdmin.email,
    contactNumber: updatedSchoolAdmin.contactNumber,
    principalName: updatedSchoolAdmin.principalName,
    website: updatedSchoolAdmin.website,
    establishedYear: updatedSchoolAdmin.establishedYear,
    schoolType: updatedSchoolAdmin.schoolType,
    boardAffiliation: updatedSchoolAdmin.boardAffiliation,
    totalStudents: updatedSchoolAdmin.totalStudents,
    totalTeachers: updatedSchoolAdmin.totalTeachers,
    activeStudents: updatedSchoolAdmin.activeStudents,
    activeTeachers: updatedSchoolAdmin.activeTeachers,
    classes: updatedSchoolAdmin.classes,
    streams: updatedSchoolAdmin.streams,
    subscriptionPlan: updatedSchoolAdmin.subscriptionPlan,
    subscriptionExpiry: updatedSchoolAdmin.subscriptionExpiry,
    status: updatedSchoolAdmin.status,
    verificationStatus: updatedSchoolAdmin.verificationStatus,
    registrationDate: updatedSchoolAdmin.registrationDate,
    lastUpdated: updatedSchoolAdmin.lastUpdated,
  };

  res.json({
    success: true,
    message: "Profile updated successfully",
    updatedProfile: responseData,
  });
});

// PUT /api/school-admin/profile/password
const updateSchoolAdminPassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ message: "Please provide both current and new password" });
  }

  if (newPassword.length < 6) {
    return res.status(400).json({ message: "Password must be at least 6 characters long" });
  }

  const schoolAdmin = await SchoolAdmin.findById(req.user._id);
  
  if (!schoolAdmin) {
    return res.status(404).json({ message: "School Admin not found" });
  }

  // Verify current password
  const isMatch = await schoolAdmin.matchPassword(currentPassword);
  if (!isMatch) {
    return res.status(400).json({ message: "Current password is incorrect" });
  }

  // Update password
  schoolAdmin.password = newPassword;
  await schoolAdmin.save();

  res.json({
    success: true,
    message: "Password updated successfully",
  });
});

// GET /api/school-admin/dashboard/stats
const getDashboardStats = asyncHandler(async (req, res) => {
  try {
    const schoolAdminId = req.user._id;
    
    // Get school admin with schoolId
    const schoolAdmin = await SchoolAdmin.findById(schoolAdminId).select("schoolName schoolId totalStudents totalTeachers");
    
    if (!schoolAdmin) {
      return res.status(404).json({ 
        success: false, 
        message: "School Admin not found" 
      });
    }

    // Import CSV models
    const SchoolStudentCSV = require("../models/webapp-models/schoolStudentCSVModel");
    const SchoolTeacherCSV = require("../models/webapp-models/schoolTeacherCSVModel");
    
    // Count CSV-uploaded students
    const studentStats = await SchoolStudentCSV.aggregate([
      { $match: { schoolAdmin: schoolAdminId } },
      { 
        $group: {
          _id: "$status",
          count: { $sum: 1 }
        }
      }
    ]);
    
    // Count CSV-uploaded teachers
    const teacherStats = await SchoolTeacherCSV.aggregate([
      { $match: { schoolAdmin: schoolAdminId } },
      { 
        $group: {
          _id: "$status",
          count: { $sum: 1 }
        }
      }
    ]);
    
    // Helper function to transform stats
    const transformStats = (statsArray) => {
      const result = {
        pending: 0,
        active: 0,
        inactive: 0,
        rejected: 0,
        total: 0
      };
      
      statsArray.forEach(stat => {
        if (stat._id in result) {
          result[stat._id] = stat.count;
          result.total += stat.count;
        }
      });
      
      return result;
    };

    const studentCSVStats = transformStats(studentStats);
    const teacherCSVStats = transformStats(teacherStats);

    // Calculate active counts
    const activeStudents = studentCSVStats.active || 0;
    const inactiveStudents = studentCSVStats.inactive || 0;
    const activeTeachers = teacherCSVStats.active || 0;
    const inactiveTeachers = teacherCSVStats.inactive || 0;

    // Get assessment counts using schoolId
    const [totalStandard, totalSAT, recentStandard, recentSAT] = await Promise.all([
      AssessmentUpload.countDocuments({ schoolId: schoolAdmin.schoolId }),
      SatAssessment.countDocuments({ schoolId: schoolAdmin.schoolId }),
      AssessmentUpload.countDocuments({ 
        schoolId: schoolAdmin.schoolId,
        createdAt: { $gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) }
      }),
      SatAssessment.countDocuments({ 
        schoolId: schoolAdmin.schoolId,
        createdAt: { $gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) }
      })
    ]);

    // Calculate totals
    const totalUploads = totalStandard + totalSAT;
    const recentUploads = recentStandard + recentSAT;
    const studentAttemptsTotal = 0;

    // Calculate engagement rate
    const totalCSVUsers = studentCSVStats.total + teacherCSVStats.total;
    const activeCSVUsers = activeStudents + activeTeachers;
    const engagementRate = totalCSVUsers > 0 ? Math.round((activeCSVUsers / totalCSVUsers) * 100) : 0;

    // Placeholder data
    const averageScore = 0;

    res.json({
      success: true,
      stats: {
        generatedAssessments: {
          total: totalUploads || 0,
          recent: recentUploads || 0,
          activeTeachers: activeTeachers,
          inactiveTeachers: inactiveTeachers
        },
        studentAttempts: {
          total: studentAttemptsTotal,
          activeStudents: activeStudents,
          inactiveStudents: inactiveStudents
        },
        analytics: {
          engagementRate: engagementRate,
          totalAssessments: totalUploads || 0,
          averageScore: averageScore
        },
        students: {
          total: studentCSVStats.total || 0,
          active: activeStudents,
          pending: studentCSVStats.pending || 0
        },
        teachers: {
          total: teacherCSVStats.total || 0,
          active: activeTeachers,
          pending: teacherCSVStats.pending || 0
        },
        schoolInfo: {
          name: schoolAdmin?.schoolName || "Your School",
          schoolId: schoolAdmin?.schoolId || "",
          totalStudents: studentCSVStats.total || 0,
          totalTeachers: teacherCSVStats.total || 0
        }
      }
    });
  } catch (error) {
    console.error("Error fetching dashboard stats:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching dashboard statistics",
      error: error.message
    });
  }
});

module.exports = {
  registerSchoolAdmin,
  authSchoolAdmin,
  getSchoolAdminProfile,
  updateSchoolAdminProfile,
  updateSchoolAdminPassword,
  getDashboardStats,
};