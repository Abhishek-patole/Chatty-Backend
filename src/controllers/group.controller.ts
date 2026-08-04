import type { Request, Response } from "express";
import Group from "../models/group.model.js";
import Message from "../models/message.model.js";
import { CreateGroupSchema } from "../schemas/group.schema.js";
import { io, getReceiverSocketId } from "../lib/socket.js";
import cloudinary from "../lib/cloudinary.js";

type AuthRequest = Request & {
  user?: any;
};

export const createGroup = async (req: AuthRequest, res: Response) => {
  try {
    const validatedBody = CreateGroupSchema.parse(req.body);
    let { name, members, avatar } = validatedBody;
    const adminId = req.user?._id;

    if (avatar && avatar.startsWith("data:image/")) {
      const uploadResponse = await cloudinary.uploader.upload(avatar);
      avatar = uploadResponse.secure_url;
    }

    // Admin should be a member too, ensure it's in the list
    const memberObjects = Array.from(new Set([...members, adminId.toString()])).map((userId) => ({
      userId,
      joinedAt: new Date(),
    }));

    const newGroup = new Group({
      name,
      avatar: avatar || "",
      admin: adminId,
      members: memberObjects,
    });

    await newGroup.save();

    // Create system message
    const systemMessage = new Message({
      senderId: adminId,
      groupId: newGroup._id,
      text: `${req.user.fullName} created the group "${name}"`,
      isSystem: true,
    });
    await systemMessage.save();

    newGroup.lastMessage = systemMessage._id as any;
    await newGroup.save();

    // Notify online members to join room and update UI
    const populatedGroup = await newGroup.populate("lastMessage");
    memberObjects.forEach((m) => {
      const socketId = getReceiverSocketId(m.userId.toString());
      if (socketId) {
        const socket = io.sockets.sockets.get(socketId);
        if (socket) socket.join(populatedGroup._id.toString());
        io.to(socketId).emit("addedToGroup", populatedGroup);
      }
    });

    res.status(201).json(populatedGroup);
  } catch (error: any) {
    console.log("Error in createGroup controller:", error);
    res.status(400).json({ message: error.message || "Internal Server Error" });
  }
};

export const getGroups = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?._id;
    const groups = await Group.find({ "members.userId": userId })
      .populate("lastMessage")
      .sort({ updatedAt: -1 });

    const groupsWithUnread = await Promise.all(
      groups.map(async (group) => {
        const member = group.members.find((m) => m.userId.toString() === userId.toString());
        const lastReadAt = member ? member.lastReadAt : new Date(0);
        const joinedAt = member ? member.joinedAt : new Date(0);
        
        const unreadCount = await Message.countDocuments({
          groupId: group._id,
          createdAt: { $gt: lastReadAt, $gte: joinedAt },
          senderId: { $ne: userId } // Don't count own messages
        });

        return {
          ...group.toObject(),
          unreadCount,
        };
      })
    );

    res.status(200).json(groupsWithUnread);
  } catch (error) {
    console.log("Error in getGroups controller:", error);
    res.status(500).json({ message: "Internal Server Error" });
  }
};

export const markGroupAsRead = async (req: AuthRequest, res: Response) => {
  try {
    const { id: groupId } = req.params;
    const userId = req.user?._id;

    await Group.updateOne(
      { _id: groupId, "members.userId": userId },
      { $set: { "members.$.lastReadAt": new Date() } }
    );

    res.status(200).json({ message: "Group marked as read" });
  } catch (error) {
    console.log("Error in markGroupAsRead controller:", error);
    res.status(500).json({ message: "Internal Server Error" });
  }
};

export const updateGroupSettings = async (req: AuthRequest, res: Response) => {
  try {
    const { id: groupId } = req.params;
    const { name, avatar } = req.body;
    const adminId = req.user?._id;

    const group = await Group.findOne({ _id: groupId, admin: adminId });
    if (!group) {
      return res.status(403).json({ message: "Not authorized or group not found" });
    }

    if (name) group.name = name;
    
    if (avatar !== undefined) {
      if (avatar && avatar.startsWith("data:image/")) {
        const uploadResponse = await cloudinary.uploader.upload(avatar);
        group.avatar = uploadResponse.secure_url;
      } else {
        group.avatar = avatar;
      }
    }

    await group.save();

    const systemMessage = new Message({
      senderId: adminId,
      groupId: group._id,
      text: `${req.user.fullName} updated the group settings`,
      isSystem: true,
    });
    await systemMessage.save();
    group.lastMessage = systemMessage._id as any;
    await group.save();

    io.to(groupId.toString()).emit("newMessage", systemMessage);

    res.status(200).json(group);
  } catch (error) {
    console.log("Error in updateGroupSettings controller:", error);
    res.status(500).json({ message: "Internal Server Error" });
  }
};

export const addMembers = async (req: AuthRequest, res: Response) => {
  try {
    const { id: groupId } = req.params;
    const { members } = req.body; // array of userIds
    const adminId = req.user?._id;

    const group = await Group.findOne({ _id: groupId, admin: adminId });
    if (!group) {
      return res.status(403).json({ message: "Not authorized or group not found" });
    }

    const existingMemberIds = group.members.map((m) => m.userId.toString());
    const newMembers = members.filter((id: string) => !existingMemberIds.includes(id));

    if (newMembers.length === 0) {
      return res.status(400).json({ message: "All provided users are already members" });
    }

    const memberObjects = newMembers.map((userId: string) => ({
      userId,
      joinedAt: new Date(),
      lastReadAt: new Date(),
    }));

    group.members.push(...memberObjects as any);
    await group.save();

    const systemMessage = new Message({
      senderId: adminId,
      groupId: group._id,
      text: `${req.user.fullName} added ${newMembers.length} member(s)`,
      isSystem: true,
    });
    await systemMessage.save();
    group.lastMessage = systemMessage._id as any;
    await group.save();

    io.to(groupId.toString()).emit("newMessage", systemMessage);

    const populatedGroup = await group.populate("lastMessage");
    newMembers.forEach((userId: string) => {
      const socketId = getReceiverSocketId(userId);
      if (socketId) {
        const socket = io.sockets.sockets.get(socketId);
        if (socket) socket.join(populatedGroup._id.toString());
        io.to(socketId).emit("addedToGroup", populatedGroup);
      }
    });

    res.status(200).json(group);
  } catch (error) {
    console.log("Error in addMembers controller:", error);
    res.status(500).json({ message: "Internal Server Error" });
  }
};

export const removeMember = async (req: AuthRequest, res: Response) => {
  try {
    const { id: groupId } = req.params;
    const { userId } = req.body;
    const adminId = req.user?._id;

    const group = await Group.findOne({ _id: groupId, admin: adminId });
    if (!group) {
      return res.status(403).json({ message: "Not authorized or group not found" });
    }

    if (userId.toString() === adminId.toString()) {
      return res.status(400).json({ message: "Admin cannot remove themselves" });
    }

    group.members = group.members.filter((m) => m.userId.toString() !== userId.toString()) as any;
    await group.save();

    const systemMessage = new Message({
      senderId: adminId,
      groupId: group._id,
      text: `${req.user.fullName} removed a member`,
      isSystem: true,
    });
    await systemMessage.save();
    group.lastMessage = systemMessage._id as any;
    await group.save();

    io.to(groupId.toString()).emit("newMessage", systemMessage);

    const socketId = getReceiverSocketId(userId.toString());
    if (socketId) {
      const socket = io.sockets.sockets.get(socketId);
      if (socket) socket.leave(groupId.toString());
      io.to(socketId).emit("removedFromGroup", groupId);
    }

    res.status(200).json(group);
  } catch (error) {
    console.log("Error in removeMember controller:", error);
    res.status(500).json({ message: "Internal Server Error" });
  }
};

export const leaveGroup = async (req: AuthRequest, res: Response) => {
  try {
    const { id: groupId } = req.params;
    const userId = req.user?._id;

    const group = await Group.findById(groupId);
    if (!group) {
      return res.status(404).json({ message: "Group not found" });
    }

    const memberExists = group.members.some((m) => m.userId.toString() === userId.toString());
    if (!memberExists) {
      return res.status(400).json({ message: "You are not a member of this group" });
    }

    group.members = group.members.filter((m) => m.userId.toString() !== userId.toString()) as any;

    const systemMessage = new Message({
      senderId: userId,
      groupId: group._id,
      text: `${req.user.fullName} left the group`,
      isSystem: true,
    });
    await systemMessage.save();

    if (group.members.length === 0) {
      await Group.findByIdAndDelete(groupId);
      await Message.deleteMany({ groupId: groupId });
      return res.status(200).json({ message: "Group deleted as it has no members left" });
    }

    if (group.admin.toString() === userId.toString()) {
      const sortedMembers = [...group.members].sort((a, b) => {
        if (a.joinedAt.getTime() === b.joinedAt.getTime()) {
          return a.userId.toString().localeCompare(b.userId.toString());
        }
        return a.joinedAt.getTime() - b.joinedAt.getTime();
      });

      group.admin = sortedMembers[0].userId;
      
      const promoteMessage = new Message({
        senderId: sortedMembers[0].userId,
        groupId: group._id,
        text: `Admin role transferred`,
        isSystem: true,
      });
      await promoteMessage.save();
      group.lastMessage = promoteMessage._id as any;
      io.to(groupId.toString()).emit("newMessage", promoteMessage);
    } else {
      group.lastMessage = systemMessage._id as any;
    }

    await group.save();
    io.to(groupId.toString()).emit("newMessage", systemMessage);

    const socketId = getReceiverSocketId(userId.toString());
    if (socketId) {
      const socket = io.sockets.sockets.get(socketId);
      if (socket) socket.leave(groupId.toString());
      io.to(socketId).emit("removedFromGroup", groupId);
    }

    res.status(200).json({ message: "Successfully left the group" });
  } catch (error) {
    console.log("Error in leaveGroup controller:", error);
    res.status(500).json({ message: "Internal Server Error" });
  }
};

export const deleteGroup = async (req: AuthRequest, res: Response) => {
  try {
    const { id: groupId } = req.params;
    const adminId = req.user?._id;

    const group = await Group.findOne({ _id: groupId, admin: adminId });
    if (!group) {
      return res.status(403).json({ message: "Not authorized or group not found" });
    }

    await Group.findByIdAndDelete(groupId);
    await Message.deleteMany({ groupId: groupId });

    io.to(groupId.toString()).emit("removedFromGroup", groupId);
    io.in(groupId.toString()).socketsLeave(groupId.toString());

    res.status(200).json({ message: "Group successfully deleted" });
  } catch (error) {
    console.log("Error in deleteGroup controller:", error);
    res.status(500).json({ message: "Internal Server Error" });
  }
};
