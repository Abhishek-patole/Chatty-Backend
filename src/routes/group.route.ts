import express from "express";
import { protectRoute } from "../middleware/auth.middleware.js";
import {
  createGroup,
  getGroups,
  markGroupAsRead,
  updateGroupSettings,
  addMembers,
  removeMember,
  leaveGroup,
  deleteGroup,
} from "../controllers/group.controller.js";

const router = express.Router();

router.post("/", protectRoute, createGroup);
router.get("/", protectRoute, getGroups);
router.put("/:id/read", protectRoute, markGroupAsRead);

router.put("/:id/settings", protectRoute, updateGroupSettings);
router.post("/:id/members/add", protectRoute, addMembers);
router.delete("/:id/members/remove", protectRoute, removeMember);
router.post("/:id/leave", protectRoute, leaveGroup);
router.delete("/:id", protectRoute, deleteGroup);
export default router;
