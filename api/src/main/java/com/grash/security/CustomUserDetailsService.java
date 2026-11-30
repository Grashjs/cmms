package com.grash.security;

import com.grash.service.UserService;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Lazy;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
public class CustomUserDetailsService implements UserDetailsService {

    @Autowired
    @Lazy
    private UserService userService;

    @Override
    @Transactional(readOnly = true)
    public CustomUserDetail loadUserByUsername(String username) throws UsernameNotFoundException {
        // Password authentication always uses current credentials.
        return CustomUserDetail.builder().user(userService.whoami(username, false)).build();
    }

    @Transactional(readOnly = true)
    public CustomUserDetail loadUserForToken(String username) {
        return CustomUserDetail.builder().user(userService.whoami(username, true)).build();
    }
}
